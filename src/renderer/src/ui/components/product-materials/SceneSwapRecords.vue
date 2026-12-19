<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { askConfirm } from '@/lib/askUser'
/** 拆图换景 · 换场景记录：试图满意后做完整批、确认要看一下的图；点开用「AI 修图」同一个批次面板 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BatchPanel from '../../views/garment-studio/BatchPanel.vue'
import SwapImage from '../../views/garment-studio/SwapImage.vue'
import type { SceneSwapBatch, SceneSwapItem } from '../../../../../shared/sceneSwap'
import { useSceneSwapJobs } from './sceneSwapJobs'

const { t, locale } = useI18n()
const jobs = useSceneSwapJobs()
const { batches, busy, info, openId } = jobs
const opened = computed(() => batches.value.find((item) => item.id === openId.value))
const root = ref<HTMLElement | null>(null)
// 点开（或刚开始换）时批次面板顶替选图区；滚到面板顶上，免得停在页面中间
watch(openId, (id) => { if (id) void nextTick(() => root.value?.scrollIntoView({ block: 'nearest' })) })
const title = computed(() => (locale.value === 'zh-CN' ? ut('k_26c14f3159d0') : locale.value === 'vi-VN' ? 'Lịch sử đổi bối cảnh' : 'Swap history'))
const waitingHint = computed(() => (locale.value === 'zh-CN' ? ut('k_e2fc1d59f12d') : locale.value === 'vi-VN' ? 'Ảnh thử xong, mở ra xem' : 'Trial ready, open to continue'))
const finished = (batch: SceneSwapBatch) => batch.items.filter((row) => ['passed', 'review', 'failed', 'rejected'].includes(row.status)).length
const covers = (batch: SceneSwapBatch) => [...batch.items].sort((a, b) => Number(Boolean(b.outputFileId)) - Number(Boolean(a.outputFileId))).slice(0, 3)

async function confirmRemove() {
  const id = opened.value?.id
  if (id && (await askConfirm(t('ai.sceneSwap.confirmRemoveBatch'), { danger: true }))) void jobs.remove(id)
}
async function download(items: SceneSwapItem[]) {
  await jobs.exportItems(items.filter((item) => item.outputFileId).map((item) => ({ fileId: item.outputFileId!, name: `${item.sourceName.replace(/\.[^.]+$/, '')}_${item.sceneName}` })))
}
</script>

<template>
  <section v-if="opened" ref="root" class="pm-card ssr ssr--open" data-testid="swap-batch">
    <BatchPanel
      :batch="opened"
      :busy="busy"
      :points-per-image="info?.pointsPerImage ?? 0"
      @back="openId = ''"
      @action="(action) => jobs.act(opened!.id, action)"
      @item="(itemId, action, reasons) => jobs.actItem(opened!.id, itemId, action, reasons)"
      @remove="confirmRemove"
      @again="openId = ''"
      @download="download"
    />
  </section>
  <section v-else-if="batches.length" class="pm-card ssr" data-testid="swap-records">
    <header class="pm-card__head">
      <div class="pm-card__title"><h2>{{ title }}</h2></div>
    </header>
    <div class="ssr__grid">
      <button v-for="item in batches.slice(0, 12)" :key="item.id" type="button" class="ssr__tile" @click="openId = item.id">
        <span class="ssr__cover" :style="{ gridTemplateColumns: `repeat(${covers(item).length}, 1fr)` }"><SwapImage v-for="row in covers(item)" :key="row.id" :file-id="row.outputFileId || row.sourceFileId" :width="320" /></span>
        <strong>{{ item.title }}</strong>
        <small :class="{ 'is-ready': item.status === 'trial_ready' }">{{ item.status === 'trial_ready' ? waitingHint : t(`ai.sceneSwap.batchStatus.${item.status}`) }} · {{ t('ai.sceneSwap.done', { done: finished(item), total: item.items.length }) }}</small>
      </button>
    </div>
  </section>
</template>

<style scoped>
.ssr { --gs-line: var(--theme-border); --gs-well: var(--theme-panel-soft); --gs-hover: var(--theme-control-hover); --gs-bg: var(--theme-shell); --gs-panel: var(--theme-panel); }
.ssr__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 20px 16px; }
.ssr__tile { min-width: 0; padding: 0; border: 0; background: none; color: var(--theme-text); text-align: left; cursor: pointer; }
/* 只有一两张时也铺满整块，不留空 */
.ssr__cover { display: grid; gap: 2px; height: 124px; overflow: hidden; border-radius: 8px; background: var(--gs-well); transition: opacity .15s; }
.ssr__cover :deep(.swap-img) { height: 100%; aspect-ratio: auto; }
.ssr__tile:hover .ssr__cover { opacity: .85; }
.ssr__tile strong { display: block; margin-top: 8px; overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.ssr__tile small { color: var(--theme-text-muted); font-size: 12px; }
.ssr__tile small.is-ready { color: var(--km-brand-text); }
</style>
