<script setup lang="ts">
// 履约率：上面平台给的（没给就写没读到，不当 0），下面我们寄了几份、发了几条
import { useI18n } from 'vue-i18n'
import { formatPercent, rateTone } from './creatorHubFormat'

defineProps<{ rate?: number; samples?: number; posted?: number }>()
const { t } = useI18n()
</script>

<template>
  <div class="cf-rate" :title="t('creatorHub.find.rate.tip')">
    <b v-if="rate != null" class="vg-num" :class="`is-${rateTone(rate)}`">{{ formatPercent(rate, 0) }}</b>
    <span v-else class="vg-muted">{{ t('creatorHub.find.rate.unknown') }}</span>
    <small>{{ samples ? t('creatorHub.find.rate.ours', { n: samples, m: posted || 0 }) : t('creatorHub.find.rate.none') }}</small>
  </div>
</template>
