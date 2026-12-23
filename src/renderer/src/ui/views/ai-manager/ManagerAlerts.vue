<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { AlertTriangle, BellRing, Check } from 'lucide-vue-next'
import type { AiManagerAlert } from '../../../../../shared/aiManager'
import { problemText, problemTitle, readableIds, type useAiManager } from './useAiManager'

/** 每小时巡检发现、还没点「知道了」的异常 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const { state, busy, acknowledge } = props.manager
/** 几件同样原因的合成一条 */
const titleOf = ({ title, problem }: AiManagerAlert) => (problem && problem.count > 1 ? problemTitle(problem, t) : readableIds(title, t))
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <section v-if="state?.alerts.length" class="aim-alerts" data-testid="ai-manager-alerts">
    <header>
      <BellRing :size="16" />
      <strong>{{ t('aiManager.alerts.title', { count: state.alerts.length }) }}</strong>
      <small class="vg-muted">{{ t('aiManager.alerts.hint') }}</small>
      <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="Boolean(busy)" @click="acknowledge('all')"><Check :size="12" /> {{ t('aiManager.alerts.allSeen') }}</button>
    </header>
    <ul>
      <li v-for="item in state.alerts.slice(0, 6)" :key="item.id" :class="`aim-alerts__item--${item.level}`" :data-testid="`ai-manager-alert-${item.kind}`">
        <AlertTriangle :size="14" />
        <div>
          <b>{{ titleOf(item) }}</b>
          <span>{{ item.problem ? problemText(item.detail, t) : item.detail }}</span>
        </div>
        <time class="vg-num vg-muted">{{ time(item.at) }}</time>
        <button v-if="item.route" type="button" class="vg-btn vg-btn--xs" @click="router.push(item.route)">{{ t('aiManager.prop.goHandle') }}</button>
        <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="Boolean(busy)" @click="acknowledge(item.id)">{{ t('aiManager.prop.gotIt') }}</button>
      </li>
    </ul>
    <small v-if="state.alerts.length > 6" class="vg-muted">{{ t('aiManager.alerts.more', { count: state.alerts.length - 6 }) }}</small>
  </section>
</template>

<style scoped>
.aim-alerts { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--km-warning) 40%, var(--theme-border)); border-radius: 12px; background: color-mix(in srgb, var(--km-warning) 6%, var(--theme-panel)); }
.aim-alerts header { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; color: var(--theme-text); }
.aim-alerts header svg { color: var(--km-warning); }
.aim-alerts header strong { font-size: 14px; }
.aim-alerts header small { font-size: 12px; }
.aim-alerts header .vg-btn { margin-left: auto; }
.aim-alerts ul { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.aim-alerts li { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto auto auto; gap: 10px; align-items: center; padding: 8px 10px; border-radius: 8px; background: var(--theme-panel); font-size: 13px; }
.aim-alerts li > svg { color: var(--km-warning); }
.aim-alerts li.aim-alerts__item--critical > svg { color: var(--km-danger); }
.aim-alerts li.aim-alerts__item--critical { box-shadow: inset 3px 0 0 var(--km-danger); }
.aim-alerts li div { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.aim-alerts li b { color: var(--theme-text); font-weight: 600; }
.aim-alerts li span { color: var(--theme-text-secondary); }
.aim-alerts li time { font-size: 12px; }
@media (max-width: 700px) { .aim-alerts li { grid-template-columns: 16px minmax(0, 1fr); } .aim-alerts li time { display: none; } }
</style>
