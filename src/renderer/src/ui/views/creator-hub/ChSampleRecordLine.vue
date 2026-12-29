<script setup lang="ts">
// 「寄 3 · 发 2 · 赚 120K₫」：这位达人在本店的寄样记录，细账在提示里
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { has } from '@/lib/teamAccess'
import { formatMoney, formatMoneyShort } from './creatorHubFormat'
import type { SampleRecord } from './sampleRecords'

const props = defineProps<{ record: SampleRecord; currency: string; /** 单独一行时带上「本店」 */ named?: boolean }>()
const { t } = useI18n()
const row = computed(() => (props.record.state === 'ok' ? props.record.row : null))
/** 看不到利润的员工拿到的净赚是 0，不能当真 */
const net = computed(() => (row.value?.net != null && has('seeProfit') ? row.value.net : null))
const money = computed(() => {
  if (!row.value) return ''
  if (net.value != null) return t(net.value < 0 ? 'creatorHub.samples.record.lose' : 'creatorHub.samples.record.earn', { n: formatMoneyShort(Math.abs(net.value), props.currency) })
  if (row.value.gmv > 0) return t('creatorHub.samples.record.gmv', { n: formatMoneyShort(row.value.gmv, props.currency) })
  return row.value.fulfilled ? t('creatorHub.samples.record.noSale') : ''
})
const title = computed(() => {
  const r = row.value
  if (!r) return ''
  const gmv = formatMoney(r.gmv, props.currency)
  const account = net.value != null
    ? t('creatorHub.samples.record.tipNet', { gmv, net: formatMoney(net.value, props.currency) })
    : t(has('seeProfit') ? 'creatorHub.samples.record.tipNoNet' : 'creatorHub.samples.record.tipGmv', { gmv })
  return `${t('creatorHub.samples.record.tip', { s: r.shipped, f: r.fulfilled, o: r.overdue })}\n${account}`
})
</script>

<template>
  <span v-if="row" class="cs-record vg-num" :title="title">{{ t(named ? 'creatorHub.samples.record.lineShop' : 'creatorHub.samples.record.line', { s: row.shipped, f: row.fulfilled }) }}<template v-if="money"> · <em :class="{ 'is-loss': net != null && net < 0 }">{{ money }}</em></template></span>
  <span v-else-if="record.state === 'loading'" class="cs-record vg-muted">…</span>
  <span v-else class="cs-record vg-muted" :title="record.state === 'failed' ? t('creatorHub.samples.record.failedTip') : undefined">{{ t(`creatorHub.samples.record.${record.state}`) }}</span>
</template>
