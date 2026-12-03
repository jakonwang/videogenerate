<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ArrowRight, CheckCircle2, ChevronRight, Film, Hourglass, ListChecks, Loader2, Send, ShoppingBag, TrendingDown, TrendingUp, Undo2, Upload, XCircle } from 'lucide-vue-next'
import { aiManagerDayKey, type AiManagerAction } from '../../../../../shared/aiManager'
import { useAiProducerStore } from '@/stores/aiProducer'
import { readableIds, type useAiManager } from './useAiManager'

/** 做过的事：左边按天分组、一行一件；右边这段时间的汇总（谁定的、结果、7 天核对、还能撤销的） */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const ai = useAiProducerStore()
const { state, busy, undo } = props.manager

type Filter = 'today' | 'week' | 'blocked' | 'all'
const FILTERS: Filter[] = ['today', 'week', 'blocked', 'all']
const filter = ref<Filter>('today')
const now = Date.now()
const match = (item: AiManagerAction, key: Filter) => {
  if (key === 'today') return aiManagerDayKey(item.at) === aiManagerDayKey(now)
  if (key === 'week') return item.at > now - 7 * 86_400_000
  if (key === 'blocked') return item.by === 'blocked'
  return true
}
const actions = computed(() => state.value?.actions || [])
const list = computed(() => actions.value.filter((item) => match(item, filter.value)))
const count = (key: Filter) => actions.value.filter((item) => match(item, key)).length

const ICON = { variants: Film, clone_video: Film, publish_drafts: Send, publish_submit: Upload, ads_stop_loss: TrendingDown, ads_scale_up: TrendingUp, launch_product: ShoppingBag }
const canUndo = (item: AiManagerAction) => Boolean(item.undo && !item.undoneAt && item.status === 'done' && item.undo.until > Date.now())
const watching = (item: AiManagerAction) => !item.outcome && Boolean(item.target) && item.status === 'done' && item.by !== 'blocked'
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
/** 标题里「照「某条视频」」和原因重复，行里只留要做的事 */
const shortTitle = (item: AiManagerAction) => {
  const full = readableIds(item.title, t)
  return full.replace(/^照\s*「[^」]*」\s*/, '') || full
}

/* 按天分组：今天 / 昨天 / 具体日期 */
const days = computed(() => {
  const today = aiManagerDayKey(now)
  const yesterday = aiManagerDayKey(now - 86_400_000)
  const map = new Map<string, AiManagerAction[]>()
  for (const item of list.value) {
    const key = aiManagerDayKey(item.at)
    map.set(key, [...(map.get(key) || []), item])
  }
  return [...map.entries()].map(([key, items]) => ({
    key,
    label: key === today ? t('aiManager.log.today') : key === yesterday ? t('aiManager.log.yesterday') : new Date(items[0].at).toLocaleDateString([], { month: 'numeric', day: 'numeric', weekday: 'short' }),
    items,
  }))
})

/* 右侧汇总：跟着筛选走 */
const byCount = computed(() => (['approved', 'auto', 'blocked'] as const).map((key) => ({ key, count: list.value.filter((item) => item.by === key).length })))
const statusCount = computed(() => (['done', 'running', 'failed', 'undone'] as const).map((key) => ({ key, count: list.value.filter((item) => item.by !== 'blocked' && item.status === key).length })).filter((item) => item.count || item.key === 'done'))
const hits = computed(() => list.value.filter((item) => item.outcome?.verdict === 'hit').length)
const misses = computed(() => list.value.filter((item) => item.outcome?.verdict === 'miss').length)
const waitingCheck = computed(() => list.value.filter(watching).length)
const undoable = computed(() => actions.value.filter(canUndo))
const pct = (value: number) => (list.value.length ? Math.round((value / list.value.length) * 100) : 0)

function openRun(item: AiManagerAction) {
  if (!item.conversationId) return
  ai.panelOpen = true
  void ai.selectConversation(item.conversationId)
}
</script>

<template>
  <section class="aim-log" data-testid="ai-manager-log">
    <div class="aim-card aim-log__main">
      <div class="aim-log__hd">
        <div class="aim-log__chips">
          <button v-for="key in FILTERS" :key="key" type="button" class="aim-log__chip" :class="{ 'is-active': filter === key }" @click="filter = key">
            {{ t(`aiManager.log.${key}`) }} <i class="vg-num">{{ count(key) }}</i>
          </button>
        </div>
        <span class="aim-log__hint">{{ t('aiManager.log.hint') }}</span>
      </div>

      <template v-if="list.length">
        <template v-for="day in days" :key="day.key">
          <div class="aim-log__band"><i></i>{{ day.label }} · {{ t('aiManager.log.count', { count: day.items.length }) }}</div>
          <div v-for="item in day.items" :key="item.id" class="aim-log__row" :class="[`is-${item.by}`, `is-${item.status}`]">
            <time class="vg-num">{{ time(item.at) }}</time>
            <span class="aim-log__icon"><component :is="ICON[item.tool] || ListChecks" :size="17" /></span>
            <div class="aim-log__what">
              <b :title="readableIds(item.title, t)">{{ shortTitle(item) }}</b>
              <p :title="readableIds(item.reason, t)">
                <span v-if="item.change" class="aim-log__change vg-num">{{ item.change.label }} <s>{{ item.change.from }}</s><ArrowRight :size="11" />{{ item.change.to }}</span>
                {{ readableIds(item.reason, t) }}
              </p>
            </div>
            <span class="aim-log__by" :class="`is-${item.by}`">{{ t(`aiManager.by.${item.by}`) }}</span>
            <div class="aim-log__result">
              <span class="aim-log__status" :class="`is-${item.status}`">
                <Loader2 v-if="item.status === 'running'" :size="12" class="vg-spin" /><i v-else></i>{{ t(`aiManager.actionStatus.${item.status}`) }}
              </span>
              <small v-if="item.outcome" class="vg-num" :class="item.outcome.verdict === 'hit' ? 'is-up' : 'is-down'">
                <CheckCircle2 v-if="item.outcome.verdict === 'hit'" :size="12" /><XCircle v-else :size="12" />{{ t('aiManager.log.checked', { text: item.outcome.text }) }}
              </small>
              <small v-else-if="item.result && item.by !== 'blocked'" :title="readableIds(item.result, t)">{{ readableIds(item.result, t) }}</small>
              <small v-else-if="watching(item)"><Hourglass :size="12" />{{ t('aiManager.log.watching') }}</small>
            </div>
            <div class="aim-log__ops">
              <button v-if="canUndo(item)" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" :data-testid="`ai-manager-undo-${item.id}`" @click="undo(item.id)">
                <Loader2 v-if="busy === item.id" :size="12" class="vg-spin" /><Undo2 v-else :size="12" /> {{ t('aiManager.log.undo') }}
              </button>
              <button v-if="item.conversationId" type="button" class="aim-log__link" @click="openRun(item)">{{ t('aiManager.log.openRun') }}<ChevronRight :size="13" /></button>
              <button v-else-if="item.route && item.by !== 'blocked'" type="button" class="aim-log__link" @click="router.push(item.route)">{{ t('aiManager.log.open') }}<ChevronRight :size="13" /></button>
            </div>
          </div>
        </template>
      </template>
      <div v-else class="vg-empty aim-log__empty">
        <span class="vg-empty__icon"><ListChecks :size="22" /></span>
        <p>{{ t('aiManager.log.empty') }}</p>
      </div>
    </div>

    <aside class="aim-log__side">
      <div class="aim-card aim-log__sum">
        <span class="aim-log__label">{{ t(`aiManager.log.${filter}`) }}</span>
        <div class="aim-log__big vg-num">{{ list.length }}<small>{{ t('aiManager.log.unit') }}</small></div>
        <div class="aim-log__stack">
          <i v-for="item in byCount" v-show="item.count" :key="item.key" :class="`is-${item.key}`" :style="{ width: `${pct(item.count)}%` }"></i>
        </div>
        <dl class="aim-log__kv vg-num">
          <template v-for="item in byCount" :key="item.key">
            <dt><i class="aim-log__dot" :class="`is-${item.key}`"></i>{{ t(`aiManager.by.${item.key}`) }}</dt><dd>{{ item.count }}</dd>
          </template>
        </dl>
      </div>

      <div class="aim-card">
        <div class="aim-log__side-hd">{{ t('aiManager.log.result') }}</div>
        <dl class="aim-log__kv aim-log__kv--pad vg-num">
          <template v-for="item in statusCount" :key="item.key">
            <dt><i class="aim-log__dot" :class="`is-${item.key}`"></i>{{ t(`aiManager.actionStatus.${item.key}`) }}</dt><dd>{{ item.count }}</dd>
          </template>
          <dt><CheckCircle2 :size="13" class="is-up" />{{ t('aiManager.log.hit') }}</dt><dd>{{ hits }}</dd>
          <dt><XCircle :size="13" class="is-down" />{{ t('aiManager.log.miss') }}</dt><dd>{{ misses }}</dd>
          <dt><Hourglass :size="13" />{{ t('aiManager.log.waitCheck') }}</dt><dd>{{ waitingCheck }}</dd>
        </dl>
      </div>

      <div v-if="undoable.length" class="aim-card">
        <div class="aim-log__side-hd">{{ t('aiManager.log.canUndo') }}</div>
        <div class="aim-log__undo">
          <div v-for="item in undoable" :key="item.id">
            <span :title="readableIds(item.title, t)">{{ shortTitle(item) }}</span>
            <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="undo(item.id)"><Undo2 :size="12" /> {{ t('aiManager.log.undo') }}</button>
          </div>
        </div>
      </div>
    </aside>
  </section>
</template>

<style scoped>
.aim-log { --by-approved: var(--vg-blue, #60a5fa); --by-auto: var(--vg-accent); --by-blocked: var(--vg-red); display: grid; grid-template-columns: minmax(0, 8fr) minmax(260px, 3fr); gap: 16px; align-items: start; }
.aim-log__main { overflow: hidden; }
.aim-log__hd { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 18px; border-bottom: 1px solid var(--theme-divider); }
.aim-log__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.aim-log__chip { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: 1px solid var(--theme-border-control); border-radius: 999px; background: none; color: var(--theme-text-muted); font: inherit; font-size: 12.5px; cursor: pointer; }
.aim-log__chip i { font-style: normal; }
.aim-log__chip.is-active { border-color: color-mix(in srgb, var(--vg-accent) 55%, transparent); background: var(--vg-accent-soft); color: var(--theme-control-selected-text, var(--vg-accent)); font-weight: 600; }
.aim-log__hint { margin-left: auto; font-size: 12.5px; color: var(--theme-text-muted); }

.aim-log__band { display: flex; align-items: center; gap: 8px; padding: 8px 18px; border-bottom: 1px solid var(--theme-divider); background: linear-gradient(90deg, color-mix(in srgb, var(--vg-accent) 12%, transparent), transparent 70%); font-size: 12.5px; font-weight: 700; color: var(--theme-text-secondary); }
.aim-log__band i { width: 8px; height: 8px; border-radius: 50%; background: var(--vg-accent); }

/* 一行一件：时间 | 图标 | 做了什么 | 谁定的 | 结果 | 操作 */
.aim-log__row { display: grid; grid-template-columns: 44px 36px minmax(0, 1fr) 96px 230px 100px; gap: 14px; align-items: center; padding: 12px 18px; border-bottom: 1px solid var(--theme-divider); transition: background .15s; }
.aim-log__row:last-child { border-bottom: 0; }
.aim-log__row:hover { background: color-mix(in srgb, var(--vg-accent) 4%, transparent); }
.aim-log__row.is-blocked { background: color-mix(in srgb, var(--vg-red) 4%, transparent); }
.aim-log__row time { font-size: 12.5px; color: var(--theme-text-muted); }
.aim-log__icon { display: grid; place-items: center; width: 36px; height: 36px; border: 1px solid var(--theme-border); border-radius: 9px; background: color-mix(in srgb, var(--vg-accent) 10%, var(--theme-panel)); color: var(--vg-accent); }
.aim-log__row.is-blocked .aim-log__icon { background: color-mix(in srgb, var(--vg-red) 10%, var(--theme-panel)); color: var(--vg-red); }
.aim-log__what { min-width: 0; }
.aim-log__what b { display: block; overflow: hidden; font-size: 13.5px; font-weight: 700; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-log__what p { margin: 2px 0 0; overflow: hidden; font-size: 12.5px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-log__change { display: inline-flex; align-items: center; gap: 3px; margin-right: 6px; color: var(--theme-text-secondary); font-weight: 600; }
.aim-log__change s { color: var(--theme-text-muted); font-weight: 400; }
/* 谁定的：浅底小字，不用实心色块 */
.aim-log__by { justify-self: start; display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 6px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.aim-log__by.is-approved { background: color-mix(in srgb, var(--by-approved) 14%, transparent); color: var(--by-approved); }
.aim-log__by.is-auto { background: color-mix(in srgb, var(--by-auto) 14%, transparent); color: var(--by-auto); }
.aim-log__by.is-blocked { background: color-mix(in srgb, var(--by-blocked) 14%, transparent); color: var(--by-blocked); }
.aim-log__result { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.aim-log__status { --s: var(--theme-text-muted); display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; color: var(--s); }
.aim-log__status i { width: 7px; height: 7px; border-radius: 50%; background: var(--s); }
.aim-log__status.is-done { --s: var(--vg-green, var(--vg-accent)); }
.aim-log__status.is-running { --s: var(--vg-amber, #f59e0b); }
.aim-log__status.is-failed { --s: var(--vg-red); }
.aim-log__result small { display: flex; align-items: center; gap: 4px; overflow: hidden; font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-log__result small svg { flex: none; }
.is-up { color: var(--vg-green, var(--vg-accent)) !important; }
.is-down { color: var(--vg-red) !important; }
.aim-log__ops { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.aim-log__link { display: inline-flex; align-items: center; gap: 2px; padding: 0; border: 0; background: none; color: var(--vg-accent); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.aim-log__link:hover { text-decoration: underline; }
.aim-log__empty { padding: 48px 0; }

/* 右侧 */
.aim-log__side { position: sticky; top: 12px; display: flex; flex-direction: column; gap: 16px; }
.aim-log__sum { padding: 18px; }
.aim-log__label { font-size: 13px; color: var(--theme-text-muted); }
.aim-log__big { display: flex; align-items: baseline; gap: 6px; margin-top: 2px; font-size: 30px; font-weight: 800; line-height: 1.15; color: var(--theme-text); }
.aim-log__big small { font-size: 13.5px; font-weight: 500; color: var(--theme-text-muted); }
.aim-log__stack { display: flex; gap: 2px; height: 6px; margin: 12px 0 4px; overflow: hidden; border-radius: 3px; background: var(--theme-panel-soft); }
.aim-log__stack i.is-approved { background: var(--by-approved); }
.aim-log__stack i.is-auto { background: var(--by-auto); }
.aim-log__stack i.is-blocked { background: var(--by-blocked); }
.aim-log__kv { display: grid; grid-template-columns: 1fr auto; gap: 10px 12px; margin: 12px 0 0; font-size: 13px; }
.aim-log__kv--pad { margin: 0; padding: 12px 18px 16px; }
.aim-log__kv dt { display: flex; align-items: center; gap: 8px; color: var(--theme-text-muted); }
.aim-log__kv dd { margin: 0; text-align: right; font-weight: 700; color: var(--theme-text); }
.aim-log__dot { width: 8px; height: 8px; border-radius: 50%; background: var(--theme-text-muted); }
.aim-log__dot.is-approved { background: var(--by-approved); }
.aim-log__dot.is-auto, .aim-log__dot.is-done { background: var(--vg-accent); }
.aim-log__dot.is-blocked, .aim-log__dot.is-failed { background: var(--vg-red); }
.aim-log__dot.is-running { background: var(--vg-amber, #f59e0b); }
.aim-log__side-hd { padding: 14px 18px; border-bottom: 1px solid var(--theme-divider); font-size: 14.5px; font-weight: 800; color: var(--theme-text); }
.aim-log__undo > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; padding: 9px 18px; border-bottom: 1px solid var(--theme-divider); font-size: 12.5px; color: var(--theme-text-secondary); }
.aim-log__undo > div:last-child { border-bottom: 0; }
.aim-log__undo span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
@media (max-width: 1200px) {
  .aim-log { grid-template-columns: minmax(0, 1fr); }
  .aim-log__side { position: static; }
}
@media (max-width: 860px) {
  .aim-log__row { grid-template-columns: 44px minmax(0, 1fr); }
  .aim-log__icon { display: none; }
  .aim-log__by, .aim-log__result, .aim-log__ops { grid-column: 2; align-items: flex-start; }
  .aim-log__hint { margin-left: 0; width: 100%; }
}
</style>
