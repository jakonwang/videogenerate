<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { useRoute, useRouter } from 'vue-router'
import { WifiOff, Bot, AlertCircle, Check, CheckCheck, ChevronRight, Layers, Loader2, Pause, Play, Sparkles, Target } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmTabs from '../components/km/KmTabs.vue'
import KmFold from '../components/km/KmFold.vue'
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

/** AI 店长页：总览 / 冲第一 / 待批准 / 商品 / 素材 / 达人 / 花费 / 记录与效果 / 目标与设置 */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const manager = useAiManager()
const { state, busy, error, saved, pendingOnly, approvable, heldNotes, run, approveAll, save } = manager

type Tab = 'overview' | 'growth' | 'approvals' | 'products' | 'creatives' | 'creators' | 'outcomes' | 'spend' | 'log' | 'goals' | 'settings'
const KEYS: Tab[] = ['overview', 'growth', 'approvals', 'products', 'creatives', 'creators', 'outcomes', 'spend', 'log', 'goals', 'settings']
/** 地址里的 tab 还是原来 11 个（别处的跳转照旧有效），界面上把后面四个两两并在一起 */
const PAIRS: Array<{ key: Tab; tabs: Tab[] }> = [{ key: 'log', tabs: ['log', 'outcomes'] }, { key: 'goals', tabs: ['goals', 'settings'] }]
const tab = computed<Tab>(() => KEYS.find((key) => key === route.query.tab && (key !== 'settings' || isOwner())) || 'overview')
const pair = computed(() => PAIRS.find((item) => item.tabs.includes(tab.value)))
// 客户走云端扣点数：没有花费账本，不放这个页签
const hasSpend = ref(false)
void window.api.contentHub.aiManagerSpend?.().then((spend) => { hasSpend.value = Boolean(spend) }, () => undefined)
const tabs = computed(() => (['overview', 'growth', 'approvals', 'products', 'creatives', 'creators', 'spend', 'log', 'goals'] as Tab[])
  .filter((key) => key !== 'spend' || hasSpend.value || tab.value === 'spend')
  .map((key) => ({ key, label: PAIRS.some((item) => item.key === key) ? ut(`k_lay_core_aim_${key}`) : t(`aiManager.tabs.${key}`), count: key === 'approvals' ? pendingOnly.value.length || undefined : undefined, testid: `ai-manager-tab-${key}` })))
const setTab = (key: string) => router.replace({ query: { ...route.query, tab: key } })
/** 商品页里再分三样：投放策略、补货清单、上新清单 */
const LISTS = ['ads', 'restock', 'fresh'] as const
const list = computed(() => LISTS.find((item) => item === route.query.list) || 'ads')

const settings = computed(() => state.value?.settings)
const stats = computed(() => state.value?.stats)
const fixes = computed(() => state.value?.topFixes?.items || [])
const fixesText = computed(() => fixes.value.map((item) => `${item.subject} ${t(`aiManager.topFixes.kind.${item.kind}`)}`).join(t('aiManager.production.sep')))
const dateTime = (at?: number) => (at ? new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
</script>

<template>
  <main class="vg-scope vg-page aim" data-testid="ai-manager-page">
    <KmPageHead :icon="Bot" :title="t('aiManager.title')" :desc="t('aiManager.desc', { hour: settings?.hour ?? 9 })">
      <template #title><span v-if="settings" class="km-tag" :class="{ success: settings.enabled }">{{ t(settings.enabled ? 'aiManager.statusOn' : 'aiManager.statusOff') }}</span></template>
      <template v-if="settings">
        <span v-if="isOwner()" class="vg-muted aim__label">{{ t('aiManager.mode.label') }}</span>
        <div v-if="isOwner()" class="vg-seg" role="group" :aria-label="t('aiManager.mode.label')">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': settings.mode === 'suggest' }" @click="save({ mode: 'suggest' })">{{ t('aiManager.mode.suggest') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': settings.mode === 'auto' }" data-testid="ai-manager-mode-auto" @click="save({ mode: 'auto' })">{{ t('aiManager.mode.auto') }}</button>
        </div>
        <button v-if="isOwner()" type="button" class="vg-btn" data-testid="ai-manager-toggle" @click="save({ enabled: !settings.enabled })">
          <template v-if="settings.enabled"><Pause :size="14" /> {{ t('aiManager.pause') }}</template>
          <template v-else><Play :size="14" /> {{ t('aiManager.enable') }}</template>
        </button>
        <button type="button" class="vg-btn" :disabled="state?.running || busy === 'run'" data-testid="ai-manager-run-now" v-need="'contentHub.aiManagerRun'" @click="run">
          <Loader2 v-if="state?.running || busy === 'run'" :size="14" class="vg-spin" /><Play v-else :size="14" />
          {{ state?.running ? t('aiManager.running') : t('aiManager.runNow') }}
        </button>
      </template>
    </KmPageHead>

    <KmTabs :model-value="pair?.key || tab" :items="tabs" :aria-label="t('aiManager.title')" @update:model-value="setTab" />

    <div v-if="state?.offline" class="vg-notice vg-notice--warning aim__offline" data-testid="ai-manager-offline">
      <WifiOff :size="15" />
      <span>{{ t('aiManager.offline.banner', { time: dateTime(state.offline.since) }) }}<template v-if="state.offline.queued"> {{ t('aiManager.offline.queued', { count: state.offline.queued }) }}</template></span>
    </div>
    <div v-if="error" class="vg-notice vg-notice--danger">{{ error }}</div>

    <template v-if="state && settings && stats">
      <!-- 总览：先看出了什么事，再批，然后才是数字；其余收起 -->
      <section v-if="tab === 'overview'" class="aim__overview">
        <ManagerAlerts :manager="manager" />
        <div v-for="tip in state.delegationTips" :key="tip.tool" class="vg-notice vg-notice--accent aim__tip" :data-testid="`ai-manager-tip-${tip.tool}`">
          <Sparkles :size="15" />
          <span>{{ t('aiManager.tips.text', { tool: t(`aiManager.tool.${tip.tool}.label`), count: tip.approvals }) }}</span>
          <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="Boolean(busy)" @click="manager.dismissTip(tip.tool)">{{ t('aiManager.tips.dismiss') }}</button>
          <button v-if="isOwner()" type="button" class="vg-btn vg-btn--xs" :disabled="Boolean(busy)" @click="save({ permissions: { ...settings.permissions, [tip.tool]: 'auto' } })">{{ t('aiManager.tips.accept') }}</button>
        </div>

        <div class="aim__row aim__row--top">
          <div class="aim-card aim__waiting">
            <div class="aim__waiting-hd">
              <h3><CheckCheck :size="18" /> {{ t('aiManager.card.waiting') }} <span v-if="pendingOnly.length" class="vg-count">{{ pendingOnly.length }}</span></h3>
              <small v-if="pendingOnly.length">{{ t('aiManager.stats.expire') }}</small>
              <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!approvable.length || Boolean(busy)" data-testid="ai-manager-overview-all" v-need="'contentHub.aiManagerApproveAll'" @click="approveAll"><CheckCheck :size="14" /> {{ t('aiManager.approveAllCount', { count: approvable.length }) }}</button>
              <div v-if="heldNotes.length" class="aim__held" data-testid="ai-manager-held-note"><p v-for="note in heldNotes" :key="note.key">{{ t(`aiManager.bulk.solo.${note.key}`, { count: note.count }) }}</p></div>
            </div>
            <template v-if="pendingOnly.length">
              <ProposalCard v-for="item in pendingOnly.slice(0, 4)" :key="item.id" :item="item" :busy="busy" @approve="manager.approve(item.id)" @skip="manager.skip(item.id)" />
              <button v-if="pendingOnly.length > 4" type="button" class="vg-link aim__more" @click="setTab('approvals')">{{ t('aiManager.seeAll', { count: pendingOnly.length }) }} <ChevronRight :size="14" /></button>
            </template>
            <div v-else class="vg-empty aim__empty"><span class="vg-empty__icon"><CheckCheck :size="22" /></span><p>{{ t('aiManager.approvals.empty') }}</p></div>
          </div>
          <ManagerBrief :manager="manager" />
        </div>

        <ManagerKpis :manager="manager" />
        <ManagerProductionToday :manager="manager" />

        <KmFold v-if="fixes.length" :icon="Target" :title="`${t('aiManager.topFixes.title')} · ${fixes.length}`" :desc="fixesText" testid="ai-manager-fixes-toggle"><ManagerTopFixes :manager="manager" /></KmFold>
        <KmFold :icon="Layers" :title="ut('k_lay_core_aim_more')" :desc="ut('k_lay_core_aim_more_desc')" testid="ai-manager-more-toggle">
          <div class="aim__stack">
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
          </div>
        </KmFold>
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
      <ManagerSpend v-else-if="tab === 'spend'" />
      <section v-else-if="pair" class="aim__stack">
        <div class="vg-seg" role="group">
          <button v-for="key in pair.tabs.filter((item) => item !== 'settings' || isOwner())" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': tab === key }" :aria-pressed="tab === key" :data-testid="key === pair.key ? `ai-manager-sub-${key}` : `ai-manager-tab-${key}`" @click="setTab(key)">{{ t(`aiManager.tabs.${key}`) }}</button>
        </div>
        <ManagerLog v-if="tab === 'log'" :manager="manager" />
        <template v-else-if="tab === 'outcomes'">
          <ManagerOwnVideos :manager="manager" />
          <ManagerOutcomes :manager="manager" />
        </template>
        <ManagerGoals v-else-if="tab === 'goals'" :manager="manager" />
        <ManagerSettings v-else-if="isOwner()" :manager="manager" />
      </section>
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
.aim__label { font-size: 13px; white-space: nowrap; }
.aim__tip { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.aim__tip span { flex: 1; min-width: 200px; }
.aim__offline { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.aim__overview { display: flex; flex-direction: column; gap: 14px; }
.aim__row { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 14px; align-items: stretch; }
.aim__row--top { grid-template-columns: minmax(0, 1.9fr) minmax(0, 1fr); }
.aim__stack { display: grid; gap: 14px; }
.aim__stack > * { min-width: 0; }
.aim__stack > .vg-seg { justify-self: start; }
.aim__waiting { overflow: hidden; }
.aim__waiting-hd { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; min-height: 56px; padding: 10px 16px; }
.aim__waiting-hd h3 { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--km-text); font-size: 15px; font-weight: var(--km-weight-title); }
.aim__waiting-hd h3 svg { color: var(--km-brand-text); }
.aim__waiting-hd small { color: var(--km-muted); font-size: 13px; }
.aim__waiting-hd > .vg-btn { margin-left: auto; }
.aim__held { flex-basis: 100%; color: var(--km-muted); font-size: 12px; line-height: 1.5; text-align: right; }
.aim__held p { margin: 0; }
.aim__more { display: inline-flex; align-items: center; align-self: flex-start; gap: 2px; margin: auto 16px 0; padding: 12px 0; font-size: 13px; }
.aim__empty { flex: 1; border-top: 1px solid var(--km-line); }
.aim__empty p { margin: 0; }
.aim__wait { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; }
@media (max-width: 1180px) { .aim__row, .aim__row--top { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 1360px) { .aim__label { display: none; } }
</style>
