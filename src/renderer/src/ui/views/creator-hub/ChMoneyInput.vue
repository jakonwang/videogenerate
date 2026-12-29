<script setup lang="ts">
// 填成本、运费的输入框：边填边显示软件理解成多少钱；看不懂就说看不懂，明显偏小就提醒。
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { moneyInputText, parseMoneyInput, type LowMoney } from '../../../../../shared/moneyInput'
import { exactMoney } from './exactMoney'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  modelValue: string
  currency: string
  /** 已经存着的数：没改过就不重复显示 */
  saved?: number
  low?: LowMoney | null
  /** 点过一次保存了，正等着再点一次确认 */
  asking?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const { t } = useI18n()
const read = computed(() => parseMoneyInput(props.modelValue, props.currency, props.saved))
const untouched = computed(() => props.saved != null && props.modelValue.trim() === moneyInputText(props.saved, props.currency))
const lowText = computed(() => {
  const low = props.low
  if (!low) return ''
  return low.kind === 'zeros' ? t('creatorHub.costInput.lowZeros') : t(low.kind === 'usual' ? 'creatorHub.costInput.lowUsual' : 'creatorHub.costInput.lowPrice', { money: exactMoney(low.than, props.currency) })
})
</script>

<template>
  <span class="ch-money-in">
    <input
      v-bind="$attrs"
      class="vg-input vg-input--sm ch-cost-input"
      :class="{ 'vg-input--error': read.state === 'bad' }"
      :value="modelValue"
      :aria-invalid="read.state === 'bad'"
      inputmode="decimal"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    />
    <small v-if="read.state === 'bad'" class="is-bad" role="alert">{{ t('creatorHub.costInput.unread', { sample: exactMoney(currency === 'VND' || currency === 'IDR' ? 150000 : 12.5, currency) }) }}</small>
    <small v-else-if="read.state === 'ok' && !untouched" class="is-read">= {{ exactMoney(read.value, currency) }}</small>
    <small v-if="lowText" class="is-low" :role="asking ? 'alert' : undefined">{{ lowText }}<template v-if="asking"> {{ t('creatorHub.costInput.again') }}</template></small>
  </span>
</template>

<style scoped>
.ch-money-in { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 3px; }
td.num .ch-money-in { align-items: flex-end; text-align: right; }
.ch-money-in small { max-width: 180px; font-size: 12px; line-height: 1.35; white-space: normal; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.ch-money-in small.is-bad { color: var(--km-danger); }
.ch-money-in small.is-low { color: var(--km-warning); }
</style>
