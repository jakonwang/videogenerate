<script setup lang="ts">
// 「要带的货」：一个下拉，里面可以多选；点一下马上按新的货重新判断
import { onBeforeUnmount, ref, watch } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { GOODS_KINDS, type GoodsKind } from '../../../../../shared/creatorFit'

defineProps<{ goods: GoodsKind[]; text: string; disabled?: boolean }>()
defineEmits<{ toggle: [kind: GoodsKind] }>()
const { t } = useI18n()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const outside = (event: MouseEvent) => { if (!root.value?.contains(event.target as Node)) open.value = false }
watch(open, (value) => { if (value) document.addEventListener('mousedown', outside); else document.removeEventListener('mousedown', outside) })
onBeforeUnmount(() => document.removeEventListener('mousedown', outside))
</script>

<template>
  <div ref="root" class="cf-tpl cf-goods" @keydown.esc="open && ($event.stopPropagation(), (open = false))">
    <button type="button" class="cf-tpl__btn" :aria-expanded="open" :title="text" data-testid="creator-hub-goods" @click="open = !open">{{ t('creatorHub.find.goodsLabel') }}<b>{{ text || '-' }}</b><ChevronDown :size="14" /></button>
    <div v-if="open" class="cf-tpl__menu cf-goods__menu" role="group" :aria-label="t('creatorHub.find.goodsLabel')">
      <button v-for="kind in GOODS_KINDS" :key="kind" type="button" class="cf-cat__it" :class="{ 'is-on': goods.includes(kind) }" :aria-pressed="goods.includes(kind)" :disabled="disabled" :data-testid="`creator-hub-goods-${kind}`" @click="$emit('toggle', kind)"><span>{{ t(`creatorHub.find.goods.${kind}`) }}</span><Check v-if="goods.includes(kind)" :size="15" /></button>
    </div>
  </div>
</template>
