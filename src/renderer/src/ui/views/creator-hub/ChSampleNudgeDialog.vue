<script setup lang="ts">
// 催视频：auto = 自动催设置（到货第几天催、话术）；send = 给选中的人发一条（用私信引擎，节奏和额度跟私信一样）。
import { computed, reactive, ref, watch } from 'vue'
import { vNeed } from '@/lib/teamNeed'
import { AlarmClock, Info, MessageSquare, RefreshCw, Send, Store, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { fillMessage, messageProblem } from '../../../../../shared/creatorOutreach'
import { DEFAULT_SAMPLE_NUDGE, type SampleNudge, type SampleShipRow } from '../../../../../shared/creatorSamples'
import { creatorHubError } from './creatorHubFormat'

const props = defineProps<{ open: boolean; mode: 'auto' | 'send'; rows: SampleShipRow[]; shops: CreatorHubShop[]; shop: CreatorHubShop | null; nudge: SampleNudge | null }>()
const emit = defineEmits<{ close: []; sent: [count: number]; saved: [enabled: boolean] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const form = reactive({ days: [5, 5] as [number, number], messages: ['', ''] as [string, string], second: true })
const message = ref('')
const busy = ref(false)
const error = ref('')
/** 已经排上队的店：前一个店成了、后一个店出错，再点时只补没成的 */
const started = new Set<string>()
let count = 0

watch(() => props.open, (open) => {
  if (!open) return
  error.value = ''
  started.clear()
  count = 0
  const nudge = props.nudge || DEFAULT_SAMPLE_NUDGE
  form.days = [nudge.days[0], nudge.days[1] || 5]
  form.second = nudge.days[1] > 0
  form.messages = [nudge.messages[0], nudge.messages[1] || DEFAULT_SAMPLE_NUDGE.messages[1]]
  message.value = nudge.messages[0]
})

const people = computed(() => new Set(props.rows.map((row) => `${row.sample.shopId}:${row.sample.creatorId}`)).size)
const first = computed(() => props.rows[0]?.sample)
const preview = (text: string) => fillMessage(text, { name: first.value?.creatorNickname || 'Lan', handle: first.value?.creatorHandle, product: first.value?.productTitle || 'Khuyên tai nơ' })
const problem = (text: string) => {
  const code = messageProblem(text, 500)
  return code ? (code === 'empty' ? t('creatorHub.samples.nudge.empty') : t(`creatorHub.outreach.errors.OUTREACH_MESSAGE_${code.toUpperCase()}`)) : ''
}
const sendProblem = computed(() => problem(message.value))
const autoProblem = computed(() => problem(form.messages[0]) || (form.second ? problem(form.messages[1]) : ''))

async function send() {
  if (busy.value || sendProblem.value || !props.rows.length) return
  busy.value = true
  error.value = ''
  try {
    const byShop = new Map<string, string[]>()
    for (const row of props.rows) byShop.set(row.sample.shopId, [...(byShop.get(row.sample.shopId) || []), row.sample.applyId])
    for (const [shopId, applyIds] of byShop) {
      if (started.has(shopId)) continue
      const tasks = await api.samplesNudge({ shopId, applyIds, message: message.value })
      started.add(shopId)
      count += tasks.reduce((sum, task) => sum + task.counts.queued + task.counts.running + task.counts.done, 0)
    }
    emit('sent', count)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}
async function save(enabled: boolean) {
  if (!props.shop || busy.value || (enabled && autoProblem.value)) return
  busy.value = true
  error.value = ''
  try {
    await api.saveSamplesNudge(props.shop.id, { enabled, days: [Math.round(form.days[0]) || 5, form.second ? Math.round(form.days[1]) || 5 : 0], messages: [form.messages[0], form.messages[1]] })
    emit('saved', enabled)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => [form, message.value] })
</script>

<template>
  <Teleport to="body">
    <div v-if="open && (mode === 'send' || shop)" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg co-dlg--narrow cg-dlg cs-dlg" role="dialog" aria-modal="true" data-testid="creator-hub-sample-nudge-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><AlarmClock v-if="mode === 'auto'" :size="19" /><MessageSquare v-else :size="19" /></span>
            <div>
              <h2>{{ mode === 'auto' ? t('creatorHub.samples.nudge.autoTitle') : t('creatorHub.samples.nudge.sendTitle', { n: people }) }}</h2>
              <span class="co-who"><Store :size="13" />{{ mode === 'auto' ? shop?.name : [...new Set(rows.map((row) => shops.find((item) => item.id === row.sample.shopId)?.name))].join('、') }}</span>
            </div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>

        <div v-if="mode === 'auto'" class="vg-dialog__body">
          <p class="vg-muted cs-note">{{ t('creatorHub.samples.nudge.autoHint', { name: '{name}', product: '{product}' }) }}</p>
          <div class="co-seq">
            <div class="co-seq__step">
              <label class="co-seq__days">{{ t('creatorHub.samples.nudge.firstPre') }}<input v-model.number="form.days[0]" class="vg-input vg-input--sm vg-num" type="number" min="1" max="30" />{{ t('creatorHub.samples.nudge.firstPost') }}</label>
              <textarea v-model="form.messages[0]" class="vg-textarea co-textarea co-seq__text" rows="3" maxlength="500" />
              <span class="co-seq__preview vg-muted">{{ t('creatorHub.outreach.follow.sendsAs') }}{{ preview(form.messages[0]) }}</span>
            </div>
            <div class="co-seq__step" :class="{ 'is-off': !form.second }">
              <label class="co-seq__days"><input v-model="form.second" type="checkbox" />{{ t('creatorHub.samples.nudge.secondPre') }}<input v-model.number="form.days[1]" class="vg-input vg-input--sm vg-num" type="number" min="1" max="30" :disabled="!form.second" />{{ t('creatorHub.samples.nudge.secondPost') }}</label>
              <textarea v-if="form.second" v-model="form.messages[1]" class="vg-textarea co-textarea co-seq__text" rows="3" maxlength="500" />
              <span v-if="form.second" class="co-seq__preview vg-muted">{{ t('creatorHub.outreach.follow.sendsAs') }}{{ preview(form.messages[1]) }}</span>
            </div>
          </div>
          <div class="co-pace"><Info :size="15" /><span>{{ t('creatorHub.samples.nudge.autoNote') }}</span></div>
          <div v-if="autoProblem" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ autoProblem }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>
        <div v-else class="vg-dialog__body">
          <textarea v-model="message" class="vg-textarea co-textarea" rows="4" maxlength="500" data-testid="creator-hub-sample-nudge-text" />
          <span class="co-seq__preview vg-muted">{{ t('creatorHub.outreach.follow.sendsAs') }}{{ preview(message) }}</span>
          <div class="co-pace"><Info :size="15" /><span>{{ t('creatorHub.samples.nudge.sendNote') }}</span></div>
          <div v-if="sendProblem" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ sendProblem }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>

        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.samples.nudge.footTip') }}</span>
          <div class="vg-dialog__foot-actions">
            <template v-if="mode === 'auto'">
              <button v-if="nudge?.enabled" class="vg-btn vg-btn--outline" :disabled="busy" @click="save(false)">{{ t('creatorHub.samples.nudge.turnOff') }}</button>
              <button v-else class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
              <button class="vg-btn vg-btn--primary" :disabled="busy || Boolean(autoProblem)" data-testid="creator-hub-sample-nudge-save" @click="save(true)"><RefreshCw v-if="busy" :size="14" class="vg-spin" /><AlarmClock v-else :size="14" />{{ nudge?.enabled ? t('creatorHub.samples.rules.save') : t('creatorHub.samples.rules.saveOn') }}</button>
            </template>
            <template v-else>
              <button class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
              <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || Boolean(sendProblem)" data-testid="creator-hub-sample-nudge-send" @click="send"><RefreshCw v-if="busy" :size="14" class="vg-spin" /><Send v-else :size="14" />{{ t('creatorHub.samples.ship.nudgeN', { n: people }) }}</button>
            </template>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
