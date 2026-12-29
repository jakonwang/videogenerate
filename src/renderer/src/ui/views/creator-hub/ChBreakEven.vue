<script setup lang="ts">
// 「寄 1 份约多少，卖几单回本」：给了商品就按那款算，没给就按这家店卖得最好的那款；算不出就说为什么
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { can, has } from '@/lib/teamAccess'
import { breakEvenState, type ProductFact } from '../../../../../shared/productFacts'
import type { GoodsKind } from '../../../../../shared/creatorFit'
import { formatCount, formatMoney } from './creatorHubFormat'

const props = defineProps<{ shopId?: string; productId?: string; title?: string; goods?: GoodsKind[]; /** 地方小：按哪款算只放在提示里 */ brief?: boolean }>()
const { t } = useI18n()
const allowed = has('seeProfit') && can('tiktokCreatorHub.outreachProductFacts')
const fact = ref<ProductFact | null>(null)
let seq = 0
watch(() => [props.shopId, props.productId, (props.goods || []).join()].join('|'), async () => {
  const mine = ++seq
  fact.value = null
  if (!allowed || !props.shopId) return
  try {
    const value = await window.api.tiktokCreatorHub.outreachProductFacts(props.productId ? { shopId: props.shopId, productIds: [props.productId] } : { shopId: props.shopId, productIds: [], best: props.goods ? [...props.goods] : [] })
    if (mine === seq) fact.value = Object.values(value)[0] || null
  } catch { /* 算不出就不显示 */ }
}, { immediate: true })
const name = computed(() => props.title || fact.value?.title || '')
const text = computed(() => {
  if (!fact.value) return ''
  const state = breakEvenState(fact.value)
  const back = state === 'orders' ? t('creatorHub.reach.breakEven', { n: formatCount(fact.value.breakEvenOrders!) }) : t(`creatorHub.reach.back.${state}`)
  return fact.value.sampleCost ? `${t('creatorHub.reach.sampleCost', { money: formatMoney(fact.value.sampleCost, fact.value.currency) })} · ${back}` : back
})
</script>

<template>
  <span v-if="text" class="cf-even" data-testid="creator-hub-break-even" :title="[name && t('creatorHub.find.even.by', { title: name }), fact?.shippingUnknown && t('creatorHub.find.even.noShip')].filter(Boolean).join('\n')"><b>{{ text }}</b><small v-if="name && !brief">{{ t('creatorHub.find.even.by', { title: name }) }}</small></span>
</template>
