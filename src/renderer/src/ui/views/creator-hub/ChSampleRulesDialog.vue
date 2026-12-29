<script setup lang="ts">
// 自动审核规则：勾上的条件都满足才算「符合」。下面实时算「按这套规则，现在的待审会怎样」。
import { computed, reactive, ref, watch } from 'vue'
import { AlertTriangle, Bot, Info, RefreshCw, Store, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { DEFAULT_SAMPLE_RULES, type SampleRules } from '../../../../../shared/creatorSamples'
import { moneyInputText, parseMoneyInput } from '../../../../../shared/moneyInput'
import { creatorHubError, formatCount, regionMoney } from './creatorHubFormat'
import ChMoneyInput from './ChMoneyInput.vue'

const props = defineProps<{ open: boolean; shop: CreatorHubShop | null; rules: SampleRules | null; platformAuto?: boolean; approvedToday: number }>()
const emit = defineEmits<{ close: []; saved: [enabled: boolean] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

type NumKey = 'followersMin' | 'gmvMin' | 'platformRateMin' | 'noVideoMax' | 'dailyMax' | 'costManualAbove'
const NUM_KEYS: NumKey[] = ['followersMin', 'gmvMin', 'platformRateMin', 'noVideoMax', 'dailyMax', 'costManualAbove']
/** 不勾时的默认值（勾上时填进去） */
const FALLBACK: Record<NumKey, number> = { followersMin: 1500, gmvMin: 1_000_000, platformRateMin: 70, noVideoMax: 2, dailyMax: 20, costManualAbove: 150_000 }

const form = reactive({ on: {} as Record<NumKey, boolean>, value: {} as Record<NumKey, number | string>, skipBlocked: true, onPass: 'approve' as SampleRules['onPass'], onFail: 'keep' as SampleRules['onFail'] })
/** 这两个是金额：当地写法 150.000 就是 15 万，不能当成 150 */
const MONEY_KEYS: NumKey[] = ['gmvMin', 'costManualAbove']
const isMoney = (key: NumKey) => MONEY_KEYS.includes(key)
const numberOf = (key: NumKey) => {
  const text = String(form.value[key] ?? '').trim()
  if (!isMoney(key)) return text ? Number(text) : NaN
  const read = parseMoneyInput(text, currency.value, props.rules?.[key])
  return read.state === 'ok' ? read.value : NaN
}
/** 勾上了却没填数字（或填了负数、看不懂）的条件 */
const badKeys = computed(() => NUM_KEYS.filter((key) => form.on[key] && !(numberOf(key) >= 0)))
const preview = ref<{ approve: number; reject: number; keep: number; reasons: Record<string, number> } | null>(null)
const busy = ref(false)
const error = ref('')
const currency = computed(() => regionMoney(props.shop?.region) || 'VND')

watch(() => props.open, (open) => {
  if (!open) return
  error.value = ''
  preview.value = null
  const rules = props.rules || DEFAULT_SAMPLE_RULES
  for (const key of NUM_KEYS) {
    const value = rules[key]
    form.on[key] = value != null
    const shown = value == null ? FALLBACK[key] : key === 'platformRateMin' ? Math.round(value * 100) : value
    form.value[key] = isMoney(key) ? moneyInputText(shown, currency.value) : shown
  }
  form.skipBlocked = rules.skipBlocked
  form.onPass = rules.onPass
  form.onFail = rules.onFail
  void refresh()
})

function payload(enabled: boolean): Partial<SampleRules> {
  const out: Partial<SampleRules> = { enabled, skipBlocked: form.skipBlocked, onPass: form.onPass, onFail: form.onFail }
  for (const key of NUM_KEYS) {
    const raw = numberOf(key)
    ;(out as Record<string, unknown>)[key] = form.on[key] && Number.isFinite(raw) ? (key === 'platformRateMin' ? raw / 100 : raw) : null
  }
  return out
}

let seq = 0
let timer: ReturnType<typeof setTimeout> | null = null
async function refresh() {
  if (!props.shop || !props.open || badKeys.value.length) return
  const id = ++seq
  try {
    const value = await api.samplesRulesPreview(props.shop.id, payload(true))
    if (id === seq) { preview.value = value; error.value = '' }
  } catch (err) { if (id === seq) error.value = creatorHubError(err, t) }
}
watch(form, () => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { timer = null; void refresh() }, 300)
}, { deep: true })

const reasonList = computed(() => Object.entries(preview.value?.reasons || {}).map(([code, n]) => `${t(`creatorHub.samples.rules.why.${code}`)} ${n}`).join('、'))

async function save(enabled: boolean) {
  if (!props.shop || busy.value || (enabled && badKeys.value.length)) return
  busy.value = true
  error.value = ''
  try {
    await api.saveSamplesRules(props.shop.id, payload(enabled))
    emit('saved', enabled)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => form })
</script>

<template>
  <Teleport to="body">
    <div v-if="open && shop" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg co-dlg--narrow cg-dlg cs-dlg" role="dialog" aria-modal="true" data-testid="creator-hub-sample-rules-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Bot :size="19" /></span>
            <div><h2>{{ t('creatorHub.samples.rules.title') }}</h2><span class="co-who"><Store :size="13" />{{ shop.name }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="cs-sect">
            <h4>{{ t('creatorHub.samples.rules.whoTitle') }}<small>{{ t('creatorHub.samples.rules.whoHint') }}</small></h4>
            <label v-for="key in (['followersMin', 'gmvMin', 'platformRateMin', 'noVideoMax'] as const)" :key="key" class="cs-rule" :class="{ 'is-off': !form.on[key] }">
              <input v-model="form.on[key]" type="checkbox" />
              <span>{{ t(`creatorHub.samples.rules.${key}.pre`, { cur: currency }) }}</span>
              <ChMoneyInput v-if="isMoney(key)" :model-value="String(form.value[key] ?? '')" :currency="currency" :saved="rules?.[key] ?? undefined" :disabled="!form.on[key]" @update:model-value="form.value[key] = $event" />
              <input v-else v-model.number="form.value[key]" class="vg-input vg-input--sm vg-num" :class="{ 'vg-input--error': badKeys.includes(key) }" type="number" min="0" :disabled="!form.on[key]" />
              <span>{{ t(`creatorHub.samples.rules.${key}.post`, { cur: currency }) }}</span>
            </label>
            <label class="cs-rule" :class="{ 'is-off': !form.skipBlocked }"><input v-model="form.skipBlocked" type="checkbox" /><span>{{ t('creatorHub.samples.rules.skipBlocked') }}</span></label>
            <label v-for="key in (['dailyMax', 'costManualAbove'] as const)" :key="key" class="cs-rule" :class="{ 'is-off': !form.on[key] }">
              <input v-model="form.on[key]" type="checkbox" />
              <span>{{ t(`creatorHub.samples.rules.${key}.pre`, { cur: currency }) }}</span>
              <ChMoneyInput v-if="isMoney(key)" :model-value="String(form.value[key] ?? '')" :currency="currency" :saved="rules?.[key] ?? undefined" :disabled="!form.on[key]" @update:model-value="form.value[key] = $event" />
              <input v-else v-model.number="form.value[key]" class="vg-input vg-input--sm vg-num" :class="{ 'vg-input--error': badKeys.includes(key) }" type="number" min="0" :disabled="!form.on[key]" />
              <span>{{ t(`creatorHub.samples.rules.${key}.post`, { cur: currency }) }}</span>
            </label>
          </div>

          <div class="cs-sect">
            <h4>{{ t('creatorHub.samples.rules.passTitle') }}</h4>
            <div class="cg-opts cs-opts2">
              <button v-for="key in (['approve', 'suggest'] as const)" :key="key" type="button" class="cg-opt" :class="{ 'is-on': form.onPass === key }" @click="form.onPass = key">
                <span class="cg-opt__rd" /><span><b>{{ t(`creatorHub.samples.rules.pass.${key}`) }}</b><small>{{ t(`creatorHub.samples.rules.passHint.${key}`) }}</small></span>
              </button>
            </div>
            <h4>{{ t('creatorHub.samples.rules.failTitle') }}</h4>
            <div class="cg-opts cs-opts2">
              <button v-for="key in (['keep', 'reject'] as const)" :key="key" type="button" class="cg-opt" :class="{ 'is-on': form.onFail === key }" @click="form.onFail = key">
                <span class="cg-opt__rd" /><span><b>{{ t(`creatorHub.samples.rules.fail.${key}`) }}</b><small>{{ t(`creatorHub.samples.rules.failHint.${key}`) }}</small></span>
                <em v-if="key === 'keep'">{{ t('creatorHub.outreach.groups.recommended') }}</em>
              </button>
            </div>
          </div>

          <div class="co-pace cs-preview" data-testid="creator-hub-sample-rules-preview">
            <Info :size="15" />
            <span v-if="preview">{{ t('creatorHub.samples.rules.preview', { total: formatCount(preview.approve + preview.reject + preview.keep), a: preview.approve, r: preview.reject, k: preview.keep }) }}<template v-if="reasonList">（{{ reasonList }}）</template>{{ form.onPass === 'suggest' ? t('creatorHub.samples.rules.previewSuggest') : '' }}<template v-if="form.on.dailyMax"> {{ t('creatorHub.samples.rules.previewToday', { n: approvedToday }) }}</template></span>
            <span v-else>…</span>
          </div>
          <div class="vg-notice" :class="platformAuto ? 'vg-notice--warning' : ''"><AlertTriangle v-if="platformAuto" :size="16" /><Info v-else :size="16" /><span>{{ platformAuto ? t('creatorHub.samples.rules.platformOn') : platformAuto === false ? t('creatorHub.samples.rules.platformOff') : t('creatorHub.samples.rules.platformUnknown') }}</span></div>
          <div v-if="badKeys.length" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ t('creatorHub.samples.rules.needNumber') }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.samples.rules.footTip') }}</span>
          <div class="vg-dialog__foot-actions">
            <button v-if="rules?.enabled" class="vg-btn vg-btn--outline" :disabled="busy" data-testid="creator-hub-sample-rules-off" @click="save(false)">{{ t('creatorHub.samples.rules.turnOff') }}</button>
            <button v-else class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button class="vg-btn vg-btn--primary" :disabled="busy || badKeys.length > 0" data-testid="creator-hub-sample-rules-save" @click="save(true)"><RefreshCw v-if="busy" :size="14" class="vg-spin" /><Bot v-else :size="14" />{{ rules?.enabled ? t('creatorHub.samples.rules.save') : t('creatorHub.samples.rules.saveOn') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
