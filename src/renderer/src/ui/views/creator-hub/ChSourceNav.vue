<script setup lang="ts">
// 找达人的三个来源：达人广场｜合作过｜名单
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import KmSubTabs from '../../components/km/KmSubTabs.vue'
import { FIND_SOURCES, type FindSource } from './creatorHubFormat'

const value = defineModel<FindSource>({ required: true })
const { t } = useI18n()
const tabs = computed(() => FIND_SOURCES.map((key) => ({ key, label: t(`creatorHub.find.src.${key}`), title: t(`creatorHub.find.src.${key}Desc`), testid: `creator-hub-src-${key}` })))
</script>

<template>
  <KmSubTabs :model-value="value" :items="tabs" @update:model-value="value = $event as FindSource" />
</template>
