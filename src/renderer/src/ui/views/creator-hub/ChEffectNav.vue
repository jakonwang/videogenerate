<script setup lang="ts">
// 「达人账」里的四页：达人 / 投入和回报 / 视频 / 联盟订单
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import KmSubTabs from '../../components/km/KmSubTabs.vue'

const props = defineProps<{ items: string[] }>()
const value = defineModel<string>({ required: true })
const { t } = useI18n()
const tabs = computed(() => props.items.map((key) => ({ key, label: t(`creatorHub.effect.${key}`), testid: `creator-hub-effect-${key}` })))
</script>

<template>
  <KmSubTabs v-model="value" :items="tabs" />
</template>
