<script setup lang="ts">
/** 设置 → 模型配置的使用说明（默认收起，放最后；电脑端设置页和网页版设置共用）。 */
import { useI18n } from 'vue-i18n'
import { Info } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import KmFold from '../km/KmFold.vue'

const { t } = useI18n()
const NOTES = ['credentialsReuse', 'xibapiIndependent', 'reloadAfterSave', 'imageQualityForwarded']
</script>

<template>
  <KmFold :icon="Info" :title="t('settings.notes.title')" :desc="ut('k_lay_core_set_notes')" testid="settings-notes">
    <ul class="set-notes"><li v-for="key in NOTES" :key="key">{{ t(`settings.notes.items.${key}`) }}</li></ul>
  </KmFold>
</template>

<style scoped>
.set-notes { display: flex; flex-direction: column; gap: 6px; margin: 0; padding-left: 18px; color: var(--km-body); font-size: 13px; line-height: 1.6; }
</style>
