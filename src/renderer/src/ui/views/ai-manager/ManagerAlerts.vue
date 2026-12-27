<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isOwner } from '@/lib/teamAccess'
import { useRouter } from 'vue-router'
import { AlertTriangle, ChevronDown, OctagonPause } from 'lucide-vue-next'
import type { AiManagerAlert } from '../../../../../shared/aiManager'
import { problemText, problemTitle, readableIds, type useAiManager } from './useAiManager'

/** 总览最上面：正踩着的刹车，和每小时巡检发现、还没点「知道了」的异常 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const { state, busy, acknowledge, resumeTool } = props.manager
const SHOWN = 3
const open = ref(false)
const alerts = computed(() => state.value?.alerts || [])
const shown = computed(() => (open.value ? alerts.value : alerts.value.slice(0, SHOWN)))
/** 几件同样原因的合成一条 */
const titleOf = ({ title, problem }: AiManagerAlert) => (problem && problem.count > 1 ? problemTitle(problem, t) : readableIds(title, t))
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <div v-for="brake in state?.brakes || []" :key="brake.key" class="km-banner warning" :data-testid="`ai-manager-brake-${brake.key}`">
    <OctagonPause :size="16" />
    <span class="aim-alerts__brake">{{ brake.reason }}</span>
    <button v-if="brake.canResume && isOwner()" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="resumeTool(`brake:${brake.key}`)">{{ t('aiManager.digest.resume') }}</button>
  </div>
  <section v-if="alerts.length" class="aim-alerts" data-testid="ai-manager-alerts">
    <header v-if="alerts.length > 1">
      <strong>{{ t('aiManager.alerts.title', { count: alerts.length }) }}</strong>
      <small>{{ t('aiManager.alerts.hint') }}</small>
      <button v-if="alerts.length > SHOWN" type="button" class="vg-link" @click="open = !open">{{ open ? t('ai.home.briefCollapse') : t('aiManager.alerts.more', { count: alerts.length - SHOWN }) }} <ChevronDown :size="13" :class="{ 'is-open': open }" /></button>
      <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="Boolean(busy)" @click="acknowledge('all')">{{ t('aiManager.alerts.allSeen') }}</button>
    </header>
    <div v-for="item in shown" :key="item.id" class="aim-alerts__row" :class="{ 'is-critical': item.level === 'critical' }" :data-testid="`ai-manager-alert-${item.kind}`">
      <AlertTriangle :size="15" />
      <p><b>{{ titleOf(item) }}</b> {{ item.problem ? problemText(item.detail, t) : item.detail }}</p>
      <time class="vg-num">{{ time(item.at) }}</time>
      <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="Boolean(busy)" @click="acknowledge(item.id)">{{ t('aiManager.prop.gotIt') }}</button>
      <button v-if="item.route" type="button" class="vg-btn vg-btn--xs" @click="router.push(item.route)">{{ t('aiManager.prop.goHandle') }}</button>
    </div>
  </section>
</template>

<style scoped>
.aim-alerts { padding: 4px 14px; border-radius: var(--km-radius-md); background: var(--km-warning-bg); color: var(--km-body); font-size: 13px; }
.aim-alerts header, .aim-alerts__row { display: flex; align-items: center; gap: 10px; min-height: 38px; }
.aim-alerts header { gap: 12px; }
.aim-alerts header strong { color: var(--km-text); font-weight: 600; }
.aim-alerts header small, .aim-alerts time { color: var(--km-muted); font-size: 12px; }
.aim-alerts header .vg-link { display: inline-flex; align-items: center; gap: 3px; }
.aim-alerts header .vg-btn { margin-left: auto; }
.aim-alerts .is-open { transform: rotate(180deg); }
.aim-alerts__row > svg { flex: none; color: var(--km-warning); }
.aim-alerts__row.is-critical > svg { color: var(--km-danger); }
.aim-alerts__row p { flex: 1; min-width: 0; margin: 0; padding: 6px 0; line-height: 20px; overflow-wrap: anywhere; }
.aim-alerts__row b { margin-right: 6px; color: var(--km-text); font-weight: 600; }
.aim-alerts__row .vg-btn, .aim-alerts__row time { flex: none; }
.aim-alerts__brake { flex: 1; min-width: 0; }
@media (max-width: 700px) { .aim-alerts__row { flex-wrap: wrap; } .aim-alerts__row p { flex-basis: 80%; } .aim-alerts time, .aim-alerts header small { display: none; } }
</style>
