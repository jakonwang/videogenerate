<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { MessageCircle } from 'lucide-vue-next'
import { CREATOR_PICK_MAX, creatorAuto, type CreatorPickKind } from '../../../../../shared/aiManagerCaps'
import type { AiManagerCreatorTool, AiManagerSettings } from '../../../../../shared/aiManager'
import type { useAiManager } from './useAiManager'

/** 设置 · 给达人自动发私信：哪几类自己发、每天最多几人、全天合计 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, save } = props.manager
const settings = computed(() => state.value!.settings)
/** 网页上：挑人私信、搜新达人只能关，人数只能在电脑上改（回消息、要授权码不受限） */
const locked = !/Electron/i.test(navigator.userAgent)

type Row = { kind: string; tool: AiManagerCreatorTool; max: number; pick?: CreatorPickKind }
const ROWS: Row[] = [
  { kind: 'reply', tool: 'creator_reply', max: 50 },
  { kind: 'comeback', tool: 'creator_nudge', max: CREATOR_PICK_MAX.comeback, pick: 'comeback' },
  { kind: 'newstyle', tool: 'creator_nudge', max: CREATOR_PICK_MAX.newstyle, pick: 'newstyle' },
  { kind: 'trynew', tool: 'creator_nudge', max: CREATOR_PICK_MAX.trynew, pick: 'trynew' },
  { kind: 'spark', tool: 'creator_spark', max: 20 },
]
const isOn = (row: Row) => creatorAuto(settings.value, row.tool, row.kind)
const countOf = (row: Row) => (row.pick ? settings.value.caps.creators.kinds[row.pick].perShop : settings.value.limits[row.tool])
const saveKind = (kind: CreatorPickKind, value: { auto?: boolean; perShop?: number }) => ({ caps: { creators: { kinds: { [kind]: value } } } as unknown as AiManagerSettings['caps'] })

function toggle(row: Row) {
  const on = !isOn(row)
  if (!row.pick) return void save({ permissions: { [row.tool]: on ? 'auto' : 'approve' } as AiManagerSettings['permissions'] })
  // 「催视频」那项关着的话，这几类也发不了：一起打开成等批准
  const wake = on && settings.value.permissions[row.tool] === 'off' ? { permissions: { [row.tool]: 'approve' } as AiManagerSettings['permissions'] } : {}
  void save({ ...saveKind(row.pick, { auto: on }), ...wake })
}
const scoutOn = computed(() => settings.value.caps.creators.scoutSearch)
const toggleScout = () => void save({ caps: { creators: { scoutSearch: !scoutOn.value } } as unknown as AiManagerSettings['caps'] })
function numberOf(event: Event, current: number, max: number) {
  const input = event.target as HTMLInputElement
  const next = Math.round(Number(input.value))
  if (input.value.trim() === '' || !Number.isFinite(next)) { input.value = String(current); return null }
  const value = Math.min(max, Math.max(0, next))
  input.value = String(value)
  return value
}
function setCount(row: Row, event: Event) {
  const value = numberOf(event, countOf(row), row.max)
  if (value === null) return
  void save(row.pick ? saveKind(row.pick, { perShop: value }) : { limits: { [row.tool]: value } as AiManagerSettings['limits'] })
}
function setTotal(event: Event) {
  const value = numberOf(event, settings.value.caps.creators.messagesPerDay, 50)
  if (value !== null) void save({ caps: { creators: { messagesPerDay: value } } as unknown as AiManagerSettings['caps'] })
}
</script>

<template>
  <div class="vg-card aim-ca" data-testid="ai-manager-creator-auto">
    <h3><MessageCircle :size="16" /> {{ t('aiManager.creatorAuto.title') }}</h3>
    <p v-if="settings.mode !== 'auto'" class="vg-notice vg-notice--amber">{{ t('aiManager.creatorAuto.suggest') }}</p>
    <div v-for="row in ROWS" :key="row.kind" class="aim-ca__row">
      <button type="button" class="vg-switch" :class="{ 'is-on': isOn(row) }" :aria-label="t(`aiManager.creatorAuto.${row.kind}`)" :aria-pressed="isOn(row)" :disabled="locked && Boolean(row.pick) && !isOn(row)" :data-testid="`ai-manager-creator-auto-${row.kind}`" @click="toggle(row)"><span class="vg-switch__track"></span></button>
      <span>{{ t(`aiManager.creatorAuto.${row.kind}`) }}</span>
      <span class="aim-ca__num"><input class="vg-input vg-input--sm" type="number" min="0" :max="row.max" :value="countOf(row)" :disabled="locked && Boolean(row.pick)" :aria-label="t(`aiManager.creatorAuto.${row.kind}`)" :data-testid="`ai-manager-creator-count-${row.kind}`" @change="setCount(row, $event)" /><small>{{ t(row.pick ? 'aiManager.creatorAuto.perShop' : 'aiManager.creatorAuto.perDay') }}</small></span>
    </div>
    <div class="aim-ca__row aim-ca__total">
      <span>{{ t('aiManager.creatorAuto.total') }}</span>
      <span class="aim-ca__num"><input class="vg-input vg-input--sm" type="number" min="0" max="50" :value="settings.caps.creators.messagesPerDay" :disabled="locked" :aria-label="t('aiManager.creatorAuto.total')" data-testid="ai-manager-cap-messagesPerDay" @change="setTotal($event)" /><small>{{ t('aiManager.creatorAuto.perDay') }}</small></span>
    </div>
    <div class="aim-ca__row aim-ca__scout">
      <button type="button" class="vg-switch" :class="{ 'is-on': scoutOn }" :aria-label="t('aiManager.creatorAuto.scoutSearch')" :aria-pressed="scoutOn" :disabled="locked && !scoutOn" data-testid="ai-manager-creator-scout-search" @click="toggleScout"><span class="vg-switch__track"></span></button>
      <span>{{ t('aiManager.creatorAuto.scoutSearch') }}<small>{{ t('aiManager.creatorAuto.scoutSearchHint') }}</small></span>
    </div>
    <p>{{ t('aiManager.creatorAuto.keep') }}</p>
  </div>
</template>

<style scoped>
.aim-ca { display: flex; flex-direction: column; padding: 12px 16px; }
.aim-ca h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 4px; font-size: 14px; font-weight: 700; color: var(--km-text); }
.aim-ca h3 svg { color: var(--km-brand-text); }
.aim-ca p { margin: 10px 0 0; font-size: 12px; color: var(--km-muted); }
.aim-ca p.vg-notice { margin: 4px 0; }
.aim-ca__row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; min-height: 48px; border-bottom: 1px solid var(--km-border); font-size: 13px; color: var(--km-text); }
.aim-ca__total { grid-template-columns: minmax(0, 1fr) auto; border-bottom: 0; font-weight: 600; }
.aim-ca__scout { grid-template-columns: auto minmax(0, 1fr); padding: 6px 0; border-top: 1px solid var(--km-border); border-bottom: 0; }
.aim-ca__scout small { display: block; font-size: 12px; color: var(--km-muted); }
.aim-ca__num { display: flex; align-items: center; gap: 6px; }
.aim-ca__num .vg-input { width: 64px; text-align: right; font-variant-numeric: tabular-nums; }
.aim-ca__num small { min-width: 76px; font-size: 12px; font-weight: 400; color: var(--km-muted); }
</style>
