<script setup lang="ts">
// 「达人与效果」里的四页：达人库 / 投入和回报 / 视频 / 联盟订单
import { useI18n } from 'vue-i18n'

defineProps<{ items: string[] }>()
const value = defineModel<string>({ required: true })
const { t } = useI18n()
</script>

<template>
  <div class="vg-seg vg-seg--sm" role="tablist">
    <button v-for="item in items" :key="item" type="button" role="tab" class="vg-seg__btn" :class="{ 'is-active': value === item }" :aria-selected="value === item" :data-testid="`creator-hub-effect-${item}`" @click="value = item">{{ t(`creatorHub.effect.${item}`) }}</button>
  </div>
</template>
