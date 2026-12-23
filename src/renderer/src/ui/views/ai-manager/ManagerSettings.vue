<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Bell, ChevronDown, Clock3, Film, LayoutGrid, Play, Send, ShieldCheck, ShoppingBag, TrendingUp, Users } from 'lucide-vue-next'
import { AI_MANAGER_LAUNCH_MARKETS, AI_MANAGER_TOOLS, type AiManagerLaunchMarket, type AiManagerArea, type AiManagerPermission, type AiManagerSettings, type AiManagerToolKey } from '../../../../../shared/aiManager'
import type { useAiManager } from './useAiManager'
import ManagerCaps from './ManagerCaps.vue'
import ManagerClaudeGroups from './ManagerClaudeGroups.vue'
import ManagerProduction from './ManagerProduction.vue'
import ManagerAutoPublish from './ManagerAutoPublish.vue'
import ManagerCreatorSettings from './ManagerCreatorSettings.vue'
import ManagerCreatorAuto from './ManagerCreatorAuto.vue'

/** 设置：默认只露出按区域的开关和运行时间；每件事的权限和上限收在「高级设置」 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, save, busy, resumeTool } = props.manager
const router = useRouter()
const pausedList = computed(() => Object.entries(state.value?.paused || {}) as Array<[AiManagerToolKey, { until: number; reason: string }]>)
const untilText = (at: number) => new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 网页、手机上这几项只能关，不能开（规则：shared/aiManager 的 closeOnlyRemote） */
const locked = !/Electron/i.test(navigator.userAgent)
const settings = computed(() => state.value!.settings)
const AREAS: Array<{ key: AiManagerArea; icon: unknown }> = [
  { key: 'launch', icon: ShoppingBag },
  { key: 'content', icon: Film },
  { key: 'publish', icon: Send },
  { key: 'ads', icon: TrendingUp },
  { key: 'creators', icon: Users },
]
const PERMISSIONS: AiManagerPermission[] = ['auto', 'approve', 'off']
// 只传改动的那一项：连着点几下时，不会拿旧值把前一下盖掉
const setArea = (area: AiManagerArea, on: boolean) => save({ areas: { [area]: on } as AiManagerSettings['areas'] })
const setPermission = (tool: AiManagerToolKey, mode: AiManagerPermission) => save({ permissions: { [tool]: mode } as AiManagerSettings['permissions'] })
function toggleMarket(market: AiManagerLaunchMarket) {
  const current = settings.value.launchMarkets
  const next = current.includes(market) ? current.filter((item) => item !== market) : [...current, market]
  if (next.length) void save({ launchMarkets: next })
}
const setLimit = (tool: AiManagerToolKey, value: string) => save({ limits: { [tool]: Number(value) || 0 } as AiManagerSettings['limits'] })
</script>

<template>
  <section class="aim-set" data-testid="ai-manager-settings">
    <div class="aim-set__grid">
      <div class="vg-card aim-set__card">
        <h3><LayoutGrid :size="16" /> {{ t('aiManager.settings.areas') }}</h3>
        <div v-for="area in AREAS" :key="area.key" class="aim-set__area">
          <span class="aim-set__icon"><component :is="area.icon" :size="16" /></span>
          <div><strong>{{ t(`aiManager.area.${area.key}`) }}</strong><small>{{ t(`aiManager.settings.areaDesc.${area.key}`) }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.areas[area.key] }" :aria-label="t(`aiManager.area.${area.key}`)" :data-testid="`ai-manager-area-${area.key}`" @click="setArea(area.key, !settings.areas[area.key])"><span class="vg-switch__track"></span></button>
        </div>
        <div v-if="settings.areas.launch" class="aim-set__markets">
          <span class="vg-muted">{{ t('aiManager.settings.markets') }}</span>
          <button v-for="market in AI_MANAGER_LAUNCH_MARKETS" :key="market" type="button" class="vg-chip" :class="{ 'is-active': settings.launchMarkets.includes(market) }" :aria-pressed="settings.launchMarkets.includes(market)" @click="toggleMarket(market)">{{ market }}</button>
        </div>
        <p class="vg-muted aim-set__later">{{ t('aiManager.settings.later') }}</p>
      </div>

      <div class="vg-card aim-set__card">
        <h3><Clock3 :size="16" /> {{ t('aiManager.settings.when') }}</h3>
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.alwaysOn') }}<small>{{ t('aiManager.settings.alwaysOnDesc') }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.alwaysOn }" :aria-label="t('aiManager.settings.alwaysOn')" :disabled="locked && !settings.alwaysOn" data-testid="ai-manager-always-on" @click="save({ alwaysOn: !settings.alwaysOn })"><span class="vg-switch__track"></span></button>
        </div>
        <div class="aim-set__row">
          <div>{{ t('aiManager.claude.title') }}<small>{{ t('aiManager.claude.desc') }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.claudeDesk }" :aria-label="t('aiManager.claude.title')" :disabled="locked && !settings.claudeDesk" data-testid="ai-manager-claude-desk" @click="save({ claudeDesk: !settings.claudeDesk })"><span class="vg-switch__track"></span></button>
        </div>
        <div v-if="settings.claudeDesk" class="aim-set__row">
          <div>{{ t('aiManager.claude.directTitle') }}<small>{{ t('aiManager.claude.directDesc') }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.claudeDirect }" :aria-label="t('aiManager.claude.directTitle')" :disabled="locked && !settings.claudeDirect" data-testid="ai-manager-claude-direct" @click="save({ claudeDirect: !settings.claudeDirect })"><span class="vg-switch__track"></span></button>
        </div>
        <ManagerClaudeGroups v-if="settings.claudeDesk && settings.claudeDirect" :manager="manager" />
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.daily') }}<small>{{ t('aiManager.settings.dailyDesc') }}</small></div>
          <select class="vg-select vg-select--sm" :value="settings.hour" :aria-label="t('aiManager.settings.daily')" @change="save({ hour: Number(($event.target as HTMLSelectElement).value) })">
            <option v-for="h in 24" :key="h - 1" :value="h - 1">{{ String(h - 1).padStart(2, '0') }}:00</option>
          </select>
        </div>
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.useAi') }}<small>{{ t('aiManager.settings.useAiDesc') }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.useAi }" :aria-label="t('aiManager.settings.useAi')" @click="save({ useAi: !settings.useAi })"><span class="vg-switch__track"></span></button>
        </div>
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.syncAds') }}<small>{{ t('aiManager.settings.syncAdsDesc') }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.syncAds }" :aria-label="t('aiManager.settings.syncAds')" data-testid="ai-manager-sync-ads" @click="save({ syncAds: !settings.syncAds })"><span class="vg-switch__track"></span></button>
        </div>
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.hourly') }}<small>{{ t('aiManager.settings.hourlyDesc') }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.hourly }" :aria-label="t('aiManager.settings.hourly')" data-testid="ai-manager-hourly" @click="save({ hourly: !settings.hourly })"><span class="vg-switch__track"></span></button>
        </div>
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.weekly') }}<small>{{ t('aiManager.settings.weeklyDesc') }}</small></div>
          <span class="aim-set__pair">
            <select class="vg-select vg-select--sm" :value="settings.weeklyDay" :aria-label="t('aiManager.settings.weekly')" @change="save({ weeklyDay: Number(($event.target as HTMLSelectElement).value) })">
              <option v-for="day in [1, 2, 3, 4, 5, 6, 0]" :key="day" :value="day">{{ t(`aiManager.weekday.${day}`) }}</option>
            </select>
            <select class="vg-select vg-select--sm" :value="settings.weeklyHour" :aria-label="t('aiManager.settings.weekly')" @change="save({ weeklyHour: Number(($event.target as HTMLSelectElement).value) })">
              <option v-for="h in 24" :key="h - 1" :value="h - 1">{{ String(h - 1).padStart(2, '0') }}:00</option>
            </select>
          </span>
        </div>
      </div>

      <div class="vg-card aim-set__card">
        <h3><Bell :size="16" /> {{ t('aiManager.settings.alerts') }}</h3>
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.alertDesktop') }}<small>{{ t('aiManager.settings.alertDesktopDesc') }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.alertDesktop }" :aria-label="t('aiManager.settings.alertDesktop')" @click="save({ alertDesktop: !settings.alertDesktop })"><span class="vg-switch__track"></span></button>
        </div>
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.alertFeishu') }}<small>{{ t('aiManager.settings.alertFeishuDesc') }} <button type="button" class="vg-link" @click="router.push({ path: '/settings', query: { section: 'automation' } })">{{ t('aiManager.settings.feishuSetup') }}</button></small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.alertFeishu }" :aria-label="t('aiManager.settings.alertFeishu')" @click="save({ alertFeishu: !settings.alertFeishu })"><span class="vg-switch__track"></span></button>
        </div>
        <div class="aim-set__row">
          <div>{{ t('aiManager.settings.offlineAlarm') }}<small>{{ t('aiManager.settings.offlineAlarmDesc') }}</small></div>
          <button type="button" class="vg-switch" :class="{ 'is-on': settings.offlineAlarm }" :aria-label="t('aiManager.settings.offlineAlarm')" data-testid="ai-manager-offline-alarm" @click="save({ offlineAlarm: !settings.offlineAlarm })"><span class="vg-switch__track"></span></button>
        </div>
        <template v-if="pausedList.length">
          <div v-for="[tool, pause] in pausedList" :key="tool" class="aim-set__row aim-set__paused" :data-testid="`ai-manager-paused-${tool}`">
            <div>{{ t('aiManager.settings.paused', { tool: t(`aiManager.tool.${tool}.label`) }) }}<small>{{ pause.reason }} · {{ t('aiManager.settings.pausedUntil', { time: untilText(pause.until) }) }}</small></div>
            <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="resumeTool(tool)"><Play :size="13" /> {{ t('aiManager.settings.resume') }}</button>
          </div>
        </template>
      </div>

      <ManagerCaps v-if="settings.caps" :manager="manager" />
      <ManagerProduction v-if="settings.production" :manager="manager" />
      <ManagerAutoPublish v-if="settings.areas.publish" :manager="manager" />
      <ManagerCreatorAuto v-if="settings.areas.creators && settings.caps?.creators.kinds" :manager="manager" />
      <ManagerCreatorSettings v-if="settings.areas.creators" :manager="manager" />
    </div>

    <details class="vg-card aim-set__adv">
      <summary><ShieldCheck :size="16" /> {{ t('aiManager.settings.advanced') }} <small class="vg-muted">{{ t('aiManager.settings.advancedDesc') }}</small><ChevronDown :size="16" class="aim-set__chev" /></summary>
      <div class="vg-table-wrap aim-set__table">
        <table class="vg-table">
          <thead><tr><th>{{ t('aiManager.settings.tool') }}</th><th>{{ t('aiManager.settings.how') }}</th><th>{{ t('aiManager.settings.limit') }}</th><th>{{ t('aiManager.settings.guard') }}</th><th>{{ t('aiManager.settings.undo') }}</th></tr></thead>
          <tbody>
            <tr v-for="tool in AI_MANAGER_TOOLS" :key="tool.key">
              <td><b>{{ t(`aiManager.tool.${tool.key}.label`) }}</b><small>{{ t(`aiManager.tool.${tool.key}.desc`) }}</small></td>
              <td>
                <div class="vg-seg vg-seg--sm">
                  <button v-for="mode in PERMISSIONS" :key="mode" type="button" class="vg-seg__btn" :class="{ 'is-active': settings.permissions[tool.key] === mode }" :data-testid="`ai-manager-perm-${tool.key}-${mode}`" @click="setPermission(tool.key, mode)">{{ t(`aiManager.permission.${mode}`) }}</button>
                </div>
              </td>
              <td><span class="aim-set__limit"><input class="vg-input vg-input--sm" type="number" min="0" :max="tool.maxLimit" :value="settings.limits[tool.key]" :aria-label="t('aiManager.settings.limit')" @change="setLimit(tool.key, ($event.target as HTMLInputElement).value)" /><small>{{ tool.area === 'creators' ? t(`aiManager.tool.${tool.key}.unit`) : t('aiManager.settings.perDay') }}</small></span></td>
              <td class="aim-set__guard">{{ t(`aiManager.tool.${tool.key}.guard`) }}</td>
              <td>{{ t(`aiManager.undoable.${tool.undoable}`) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="aim-set__limits-note vg-muted">{{ t('aiManager.settings.limitNote') }}</p>
      <div class="aim-set__never">
        <span class="vg-muted">{{ t('aiManager.settings.never') }}</span>
        <span v-for="key in ['refund', 'delete', 'account', 'topup', 'captcha']" :key="key" class="vg-pill">{{ t(`aiManager.never.${key}`) }}</span>
      </div>
    </details>
  </section>
</template>

<style scoped>
.aim-set { display: flex; flex-direction: column; gap: 14px; }
.aim-set__grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(300px, 1fr); gap: 14px; align-items: start; }
.aim-set__card { display: flex; flex-direction: column; padding: 12px 16px; }
.aim-set__card h3, .aim-set__adv summary { display: flex; align-items: center; gap: 8px; margin: 0 0 4px; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.aim-set__card h3 svg, .aim-set__adv summary > svg:first-child { color: var(--km-brand-text); }
.aim-set__area { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 11px 0; border-bottom: 1px solid var(--theme-divider); }
.aim-set__icon { display: grid; place-items: center; width: 34px; height: 34px; border: 1px solid color-mix(in srgb, var(--vg-accent) 22%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--vg-accent) 14%, var(--theme-panel)); color: var(--km-brand-text); }
.aim-set__area strong { display: block; font-size: 13px; color: var(--theme-text); }
.aim-set__area small, .aim-set__row small { display: block; font-size: 12px; color: var(--theme-text-muted); }
.aim-set__later { margin: 10px 0 2px; font-size: 12px; }
.aim-set__row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 0; border-bottom: 1px solid var(--theme-divider); font-size: 13px; color: var(--theme-text); }
.aim-set__row:last-child, .aim-set__area:last-of-type { border-bottom: 0; }
.aim-set__adv { padding: 0; }
.aim-set__adv summary { margin: 0; padding: 12px 16px; list-style: none; cursor: pointer; }
.aim-set__adv summary::-webkit-details-marker { display: none; }
.aim-set__adv summary small { font-weight: 400; font-size: 12px; }
.aim-set__chev { margin-left: auto; color: var(--theme-text-muted); transition: transform .15s; }
.aim-set__adv[open] .aim-set__chev { transform: rotate(180deg); }
.aim-set__table { overflow-x: auto; border-top: 1px solid var(--theme-border); }
.aim-set__table table { min-width: 860px; }
.aim-set__table td { vertical-align: middle; font-size: 13px; }
.aim-set__table td b { display: block; color: var(--theme-text); }
.aim-set__table td small { display: block; font-size: 12px; color: var(--theme-text-muted); }
.aim-set__markets { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 10px 0 0; font-size: 12px; }
.aim-set__pair { display: inline-flex; gap: 6px; }
.aim-set__paused div { color: var(--vg-amber, #f59e0b); }
.aim-set__row .vg-link { font-size: 12px; }
.aim-set__limit { display: inline-flex; align-items: center; gap: 6px; }
.aim-set__limit .vg-input { width: 64px; }
.aim-set__guard { max-width: 280px; color: var(--theme-text-secondary); }
.aim-set__limits-note { margin: 0; padding: 10px 16px 0; font-size: 12px; }
.aim-set__never { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 12px 16px 14px; font-size: 12px; }
@media (max-width: 1000px) { .aim-set__grid { grid-template-columns: minmax(0, 1fr); } }
</style>
