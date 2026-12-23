<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { WifiOff, Bot, AlertCircle, Check, CheckCheck, ChevronRight, Crosshair, LayoutGrid, ListChecks, Loader2, Package, Pause, Play, Settings2, Sparkles, Target, Trophy, Users, Wallet, Workflow } from 'lucide-vue-next'
import { useAiManager } from './ai-manager/useAiManager'
import './ai-manager/aim.css'
import ProposalCard from './ai-manager/ProposalCard.vue'
import ManagerApprovals from './ai-manager/ManagerApprovals.vue'
import ManagerLog from './ai-manager/ManagerLog.vue'
import ManagerGoals from './ai-manager/ManagerGoals.vue'
import ManagerSettings from './ai-manager/ManagerSettings.vue'
import ManagerAlerts from './ai-manager/ManagerAlerts.vue'
import ManagerReview from './ai-manager/ManagerReview.vue'
import ManagerChat from './ai-manager/ManagerChat.vue'
import ManagerKpis from './ai-manager/ManagerKpis.vue'
import ManagerTopFixes from './ai-manager/ManagerTopFixes.vue'
import ManagerDigest from './ai-manager/ManagerDigest.vue'
import ManagerProductionToday from './ai-manager/ManagerProductionToday.vue'
import ApproveAllDialog from './ai-manager/ApproveAllDialog.vue'
import ManagerBrief from './ai-manager/ManagerBrief.vue'
import ManagerProducts from './ai-manager/ManagerProducts.vue'
import ManagerSupply from './ai-manager/ManagerSupply.vue'
import ManagerCreatives from './ai-manager/ManagerCreatives.vue'
import ManagerOutcomes from './ai-manager/ManagerOutcomes.vue'
import ManagerOwnVideos from './ai-manager/ManagerOwnVideos.vue'
import ManagerCreators from './ai-manager/ManagerCreators.vue'
import ManagerGrowth from './ai-manager/ManagerGrowth.vue'
import ManagerSpend from './ai-manager/ManagerSpend.vue'

/** AI 店长页：总览 / 待批准 / 商品 / 素材 / 达人 / 决策效果 / 做过的事 / 目标 / 设置 */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const manager = useAiManager()
const { state, busy, error, saved, pendingOnly, approvable, heldNotes, run, approveAll, save } = manager

type Tab = 'overview' | 'growth' | 'approvals' | 'products' | 'creatives' | 'creators' | 'outcomes' | 'spend' | 'log' | 'goals' | 'settings'
const TABS: Array<{ key: Tab; icon: unknown }> = [
  { key: 'overview', icon: LayoutGrid },
  { key: 'growth', icon: Trophy },
  { key: 'approvals', icon: CheckCheck },
  { key: 'products', icon: Package },
  { key: 'creatives', icon: Workflow },
  { key: 'creators', icon: Users },
  { key: 'outcomes', icon: Crosshair },
  { key: 'spend', icon: Wallet },
  { key: 'log', icon: ListChecks },
  { key: 'goals', icon: Target },
  { key: 'settings', icon: Settings2 },
]
const tab = computed<Tab>(() => (TABS.some((item) => item.key === route.query.tab) ? (route.query.tab as Tab) : 'overview'))
// 客户走云端扣点数：没有花费账本，不放这个页签
const hasSpend = ref(false)
void window.api.contentHub.aiManagerSpend?.().then((spend) => { hasSpend.value = Boolean(spend) }, () => undefined)
const tabs = computed(() => TABS.filter((item) => item.key !== 'spend' || hasSpend.value || tab.value === 'spend'))
const setTab = (key: Tab) => router.replace({ query: { ...route.query, tab: key } })
/** 商品页里再分三样：投放策略、补货清单、上新清单 */
const LISTS = ['ads', 'restock', 'fresh'] as const
const list = computed(() => LISTS.find((item) => item === route.query.list) || 'ads')

const settings = computed(() => state.value?.settings)
const stats = computed(() => state.value?.stats)
const dateTime = (at?: number) => (at ? new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
</script>

<template>
  <main class="vg-scope vg-page aim" data-testid="ai-manager-page">
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><Bot :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ t('aiManager.title') }}
          <span v-if="settings?.enabled" class="vg-pill vg-pill--green vg-pill--dot">{{ t('aiManager.statusOn') }}</span>
          <span v-else-if="settings" class="vg-pill">{{ t('aiManager.statusOff') }}</span>
        </h1>
        <p>{{ t('aiManager.desc', { hour: settings?.hour ?? 9 }) }}</p>
      </div>
      <div v-if="settings" class="vg-page-head__actions">
        <span class="vg-muted aim__label">{{ t('aiManager.mode.label') }}</span>
        <div class="vg-seg vg-seg--sm" role="group" :aria-label="t('aiManager.mode.label')">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': settings.mode === 'suggest' }" @click="save({ mode: 'suggest' })">{{ t('aiManager.mode.suggest') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': settings.mode === 'auto' }" data-testid="ai-manager-mode-auto" @click="save({ mode: 'auto' })">{{ t('aiManager.mode.auto') }}</button>
        </div>
        <button type="button" class="vg-btn vg-btn--sm" data-testid="ai-manager-toggle" @click="save({ enabled: !settings.enabled })">
          <template v-if="settings.enabled"><Pause :size="14" /> {{ t('aiManager.pause') }}</template>
          <template v-else><Play :size="14" /> {{ t('aiManager.enable') }}</template>
        </button>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="state?.running || busy === 'run'" data-testid="ai-manager-run-now" @click="run">
          <Loader2 v-if="state?.running || busy === 'run'" :size="14" class="vg-spin" /><Play v-else :size="14" />
          {{ state?.running ? t('aiManager.running') : t('aiManager.runNow') }}
        </button>
      </div>
    </header>

    <nav class="aim__tabs" role="tablist" :aria-label="t('aiManager.title')">
      <button v-for="item in tabs" :key="item.key" type="button" role="tab" class="aim__tab" :class="{ 'is-active': tab === item.key }" :aria-selected="tab === item.key" :data-testid="`ai-manager-tab-${item.key}`" @click="setTab(item.key)">
        <component :is="item.icon" :size="15" />{{ t(`aiManager.tabs.${item.key}`) }}
        <i v-if="item.key === 'approvals' && pendingOnly.length" class="aim-count">{{ pendingOnly.length }}</i>
      </button>
    </nav>

    <div v-if="state?.offline" class="vg-notice vg-notice--warning aim__offline" data-testid="ai-manager-offline">
      <WifiOff :size="15" />
      <span>{{ t('aiManager.offline.banner', { time: dateTime(state.offline.since) }) }}<template v-if="state.offline.queued"> {{ t('aiManager.offline.queued', { count: state.offline.queued }) }}</template></span>
    </div>
    <div v-if="error" class="vg-notice vg-notice--danger">{{ error }}</div>

    <template v-if="state && settings && stats">
      <!-- 总览 -->
      <section v-if="tab === 'overview'" class="aim__overview">
        <ManagerDigest :manager="manager" />
        <ManagerProductionToday :manager="manager" />
        <ManagerAlerts :manager="manager" />
        <div v-for="tip in state.delegationTips" :key="tip.tool" class="vg-notice vg-notice--accent aim__tip" :data-testid="`ai-manager-tip-${tip.tool}`">
          <Sparkles :size="15" />
          <span>{{ t('aiManager.tips.text', { tool: t(`aiManager.tool.${tip.tool}.label`), count: tip.approvals }) }}</span>
          <button type="button" class="vg-btn vg-btn--xs vg-btn--primary" :disabled="Boolean(busy)" @click="save({ permissions: { ...settings.permissions, [tip.tool]: 'auto' } })">{{ t('aiManager.tips.accept') }}</button>
          <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="Boolean(busy)" @click="manager.dismissTip(tip.tool)">{{ t('aiManager.tips.dismiss') }}</button>
        </div>

        <ManagerKpis :manager="manager" />
        <ManagerTopFixes :manager="manager" />

        <div class="aim__row">
          <ManagerBrief :manager="manager" />
          <div class="aim-card aim__waiting">
            <div class="aim-card__hd">
              <h3><CheckCheck :size="18" /> {{ t('aiManager.card.waiting') }} <i v-if="pendingOnly.length" class="aim-count">{{ pendingOnly.length }}</i></h3>
              <button type="button" class="vg-btn vg-btn--sm vg-btn--primary aim-card__right" :disabled="!approvable.length || Boolean(busy)" data-testid="ai-manager-overview-all" @click="approveAll"><CheckCheck :size="14" /> {{ t('aiManager.approveAllCount', { count: approvable.length }) }}</button>
              <div v-if="heldNotes.length" class="aim__held" data-testid="ai-manager-held-note"><p v-for="note in heldNotes" :key="note.key">{{ t(`aiManager.bulk.solo.${note.key}`, { count: note.count }) }}</p></div>
            </div>
            <div class="aim-card__bd">
              <div v-if="pendingOnly.length" class="aim__mini">
                <ProposalCard v-for="item in pendingOnly.slice(0, 3)" :key="item.id" :item="item" :busy="busy" @approve="manager.approve(item.id)" @skip="manager.skip(item.id)" />
                <button v-if="pendingOnly.length > 3" type="button" class="vg-link aim__more" @click="setTab('approvals')">{{ t('aiManager.seeAll', { count: pendingOnly.length }) }} <ChevronRight :size="14" /></button>
              </div>
              <p v-else class="vg-muted aim__note">{{ t('aiManager.approvals.empty') }}</p>
            </div>
          </div>
        </div>

        <ManagerCreators v-if="settings.areas.creators && state.creators?.shops.length" :manager="manager" compact @tab="setTab" />

        <div class="aim__row">
          <ManagerProducts :manager="manager" compact />
          <ManagerOutcomes :manager="manager" compact />
        </div>

        <div class="aim__row">
          <ManagerReview :manager="manager" />
          <ManagerChat :manager="manager" />
        </div>

        <ManagerCreatives :manager="manager" compact />
      </section>

      <ManagerGrowth v-else-if="tab === 'growth'" />
      <ManagerApprovals v-else-if="tab === 'approvals'" :manager="manager" />
      <section v-else-if="tab === 'products'" class="aim__stack">
        <div class="vg-seg" role="group" :aria-label="t('aiGrowth.supply.tabs.label')">
          <button v-for="item in LISTS" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': list === item }" :aria-pressed="list === item" :data-testid="`ai-manager-products-${item}`" @click="router.replace({ query: { ...route.query, list: item } })">{{ t(`aiGrowth.supply.tabs.${item}`) }}</button>
        </div>
        <ManagerProducts v-if="list === 'ads'" :manager="manager" />
        <ManagerSupply v-else :key="list" :mode="list" />
      </section>
      <ManagerCreatives v-else-if="tab === 'creatives'" :manager="manager" />
      <ManagerCreators v-else-if="tab === 'creators'" :manager="manager" @tab="setTab" />
      <section v-else-if="tab === 'outcomes'" class="aim__stack">
        <ManagerOwnVideos :manager="manager" />
        <ManagerOutcomes :manager="manager" />
      </section>
      <ManagerSpend v-else-if="tab === 'spend'" />
      <ManagerLog v-else-if="tab === 'log'" :manager="manager" />
      <ManagerGoals v-else-if="tab === 'goals'" :manager="manager" />
      <ManagerSettings v-else :manager="manager" />
    </template>
    <div v-else-if="!error" class="vg-muted aim__wait"><Loader2 :size="14" class="vg-spin" /> {{ t('aiManager.loading') }}</div>
    <Teleport to="body">
      <Transition name="vg-toast">
        <div v-if="saved" class="vg-scope vg-toast" :class="saved.ok ? 'vg-toast--success' : 'vg-toast--error'" role="status" data-testid="ai-manager-saved"><component :is="saved.ok ? Check : AlertCircle" :size="15" /> {{ saved.ok ? t('aiManager.settings.saved') : t('aiManager.settings.saveFailed', { reason: saved.text }) }}</div>
      </Transition>
    </Teleport>
    <ApproveAllDialog :manager="manager" />
  </main>
</template>

<style scoped>
.aim { display: flex; flex-direction: column; gap: 16px; }
.aim__label { font-size: 12px; }
.aim__tip { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.aim__tip span { flex: 1; min-width: 200px; }
.aim__offline { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.aim__tabs { display: flex; gap: 26px; border-bottom: 1px solid var(--theme-divider); overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
.aim__tabs::-webkit-scrollbar { display: none; }
@media (max-width: 1360px) { .aim__tabs { gap: 18px; } }
@media (max-width: 1100px) { .aim__tabs { gap: 13px; } }
.aim__tab { position: relative; display: inline-flex; align-items: center; gap: 7px; height: 42px; padding: 0; border: 0; background: none; color: var(--theme-text-muted); font: inherit; font-size: 14px; font-weight: 500; white-space: nowrap; cursor: pointer; }
.aim__tab:hover { color: var(--theme-text); }
.aim__tab.is-active { color: var(--theme-text); font-weight: 700; }
.aim__tab.is-active::after { content: ''; position: absolute; inset: auto 0 -1px; height: 2px; border-radius: 2px; background: var(--vg-accent); box-shadow: none; }
.aim__overview { display: flex; flex-direction: column; gap: 16px; }
.aim__row { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 16px; align-items: stretch; }
.aim__stack { display: grid; gap: 16px; }
.aim__stack > .vg-seg { justify-self: start; }
.aim__mini { display: flex; flex-direction: column; gap: 10px; }
.aim__more { display: inline-flex; align-self: flex-start; align-items: center; gap: 2px; font-size: 13px; }
.aim__held p { margin: 0; }
.aim__held { flex-basis: 100%; margin: 0; text-align: right; font-size: var(--km-size-caption); line-height: 1.5; color: var(--km-muted); }
.aim__note { margin: 0; font-size: 13px; }
.aim__wait { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; }
@media (max-width: 1180px) { .aim__row { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 700px) { .aim__label { display: none; } }
</style>
