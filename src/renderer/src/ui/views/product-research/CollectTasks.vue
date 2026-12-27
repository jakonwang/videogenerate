<script setup lang="ts">
import { isOwner } from '@/lib/teamAccess'
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { Loader2, RefreshCw, Search, Smartphone, Trash2, X } from 'lucide-vue-next'
import type { ProductResearchResult, ProductResearchSnapshot, ProductResearchTask } from '../../../../../shared/productResearch'
import PrPageHead from './PrPageHead.vue'
import PrPager from './PrPager.vue'
import PrThumb from './PrThumb.vue'
import { TASK_STATUS_LABEL, clockOf, formatDuration, groupByDay } from './productResearchUtils'

/** 手机采集：手机连没连上、每个采集任务跑到哪了 */
const props = defineProps<{ snapshot: ProductResearchSnapshot | null; schemeNames: Map<string, string>; onlineDevices: number }>()
const emit = defineEmits<{
  connect: []
  refresh: []
  openScheme: [id: string]
  cancel: [task: ProductResearchTask]
  retry: [task: ProductResearchTask]
  remove: [task: ProductResearchTask]
}>()

type Filter = 'all' | 'active' | 'failed' | 'completed'
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', get label() { return ut('k_778fc8f99453') } },
  { key: 'active', get label() { return ut('k_1f425b6bf0a4') } },
  { key: 'failed', get label() { return ut('k_3e3c8068bb0e') } },
  { key: 'completed', get label() { return ut('k_e99b48a29bdf') } },
]
const filter = ref<Filter>('all')
const keyword = ref('')
const page = ref(1)
const pageSize = ref(20)
watch([filter, keyword], () => { page.value = 1 })

const tasks = computed(() => [...(props.snapshot?.tasks || [])].sort((a, b) => b.createdAt - a.createdAt))
const isActive = (task: ProductResearchTask) => task.status === 'queued' || task.status === 'running'
const inFilter = (task: ProductResearchTask, key: Filter) => key === 'all' || (key === 'active' ? isActive(task) : task.status === key)
const countOf = (key: Filter) => tasks.value.filter((task) => inFilter(task, key)).length
// 没有的状态不显示；正选着的那个就算变成 0 也留着
const filters = computed(() => FILTERS.filter((item) => item.key === 'all' || countOf(item.key) || filter.value === item.key))
const schemeName = (task: ProductResearchTask) => (task.schemeId && props.schemeNames.get(task.schemeId)) || ''
const filtered = computed(() => {
  const word = keyword.value.trim().toLowerCase()
  return tasks.value.filter((task) => inFilter(task, filter.value) && `${task.keyword} ${schemeName(task)}`.toLowerCase().includes(word))
})
const groups = computed(() => groupByDay(filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value)))

const thumbs = computed(() => {
  const map = new Map<string, ProductResearchResult[]>()
  for (const result of props.snapshot?.results || []) {
    if (!result.imagePath && !result.imageDataUrl) continue
    const list = map.get(result.taskId) || []
    if (list.length < 4) map.set(result.taskId, [...list, result])
  }
  return map
})
const deviceName = (task: ProductResearchTask) => props.snapshot?.devices.find((item) => item.id === task.deviceId)?.name || ''
const progress = (task: ProductResearchTask) => (task.targetCount ? Math.min(100, Math.round((task.collectedCount / task.targetCount) * 100)) : 0)
const tone = (task: ProductResearchTask) => ({ completed: 'green', running: 'blue', failed: 'red', queued: 'amber' } as Record<string, string>)[task.status] || 'muted'
const duration = (task: ProductResearchTask) => (task.startedAt ? ut('k_22cab4284640', [formatDuration((task.completedAt || Date.now()) - task.startedAt)]) : ut('k_b2cf6d946615'))

function resetFilters() {
  filter.value = 'all'
  keyword.value = ''
}
</script>

<template>
  <section class="sp-card" data-testid="pr-tasks">
    <PrPageHead :icon="Smartphone" :title="ut('k_3a46bc1cece0')" :desc="ut('k_f02a14d3523f')" tone="green">
      <span class="pr-server"><i class="pr-dot" :class="{ 'is-on': onlineDevices > 0 }" />{{ onlineDevices ? ut('k_b444e152ac54', [onlineDevices]) : ut('k_3c1c071aabd3') }}</span>
      <button v-if="isOwner()" class="prd-btn prd-btn--primary" @click="emit('connect')"><Smartphone :size="15" />{{ ut('k_047db3a3efdf') }}</button>
    </PrPageHead>

    <div class="spr-tools">
      <button v-for="item in filters" :key="item.key" class="sp-chip" :class="{ 'is-on': filter === item.key }" @click="filter = item.key">{{ item.label }} {{ countOf(item.key) }}</button>
      <div class="sp-bar__r">
        <span class="pr-server"><i class="pr-dot" :class="{ 'is-on': snapshot?.serverRunning }" />{{ ut('k_b6da368ea9c1', [snapshot?.serverRunning ? ut('k_594249700590') : ut('k_7b0b8eb4afe2')]) }}<code v-if="snapshot?.endpoint" :title="ut('k_2c6e2c935161')">{{ snapshot.endpoint }}</code></span>
        <label v-if="tasks.length" class="prd-search"><Search :size="14" /><input v-model="keyword" class="prd-input prd-input--sm spr-search" :placeholder="ut('k_434aa56676fb')" :aria-label="ut('k_64bd2059e123')" /></label>
        <button class="prd-btn prd-btn--outline prd-btn--sm" @click="emit('refresh')"><RefreshCw :size="13" />{{ ut('k_38108eaa1d32') }}</button>
      </div>
    </div>

    <div v-if="!tasks.length" class="spr-empty">{{ ut('k_e1af0f40f840') }}</div>
    <div v-else-if="!filtered.length" class="spr-empty">{{ ut('k_38134fe1be61') }} <button class="prd-btn prd-btn--soft prd-btn--sm" @click="resetFilters">{{ ut('k_9fb7cd7753af') }}</button></div>
    <div v-for="group in groups" :key="group.day" class="spr-group">
      <h4>{{ group.day }}</h4>
      <div v-for="task in group.items" :key="task.id" class="spr-run pr-task" data-testid="pr-task">
        <div class="spr-thumbs">
          <PrThumb v-for="result in thumbs.get(task.id)" :key="result.id" :result="result" />
          <span v-if="!thumbs.get(task.id)" class="spr-thumbs__none"><Smartphone :size="18" /></span>
        </div>
        <div class="spr-name">
          <b><span class="pr-task__word" :title="task.keyword">{{ task.keyword }}</span></b>
          <small><button v-if="schemeName(task)" class="prd-link" :title="ut('k_088aee4b0f36', [schemeName(task)])" @click="emit('openScheme', task.schemeId!)">{{ schemeName(task) }}</button><span v-else>{{ ut('k_dc43e9fcdf0f') }}</span><span>· {{ task.sort === 'sales' ? ut('k_528603f7b6a9') : ut('k_208ae4efb33e') }}</span></small>
        </div>
        <div class="spr-result">
          <b :class="`is-${tone(task)}`"><Loader2 v-if="task.status === 'running'" :size="13" class="prd-spin" /><span>{{ TASK_STATUS_LABEL[task.status] }}</span></b>
          <small :title="task.error">{{ ut('k_2a97421c24de', [task.collectedCount, task.targetCount, task.error ? ` · ${task.error}` : '']) }}</small>
          <div v-if="task.status === 'running'" class="spr-progress"><i :style="{ width: `${progress(task)}%` }" /></div>
        </div>
        <div class="spr-when"><span>{{ clockOf(task.createdAt) }}</span><small :title="deviceName(task)">{{ duration(task) }}</small></div>
        <div class="spr-acts">
          <button v-if="isActive(task)" class="prd-btn prd-btn--outline prd-btn--sm" @click="emit('cancel', task)"><X :size="13" />{{ ut('k_4d0b4688c787') }}</button>
          <template v-else>
            <button v-if="task.status === 'failed' || task.status === 'cancelled'" class="prd-btn prd-btn--soft prd-btn--sm" @click="emit('retry', task)"><RefreshCw :size="13" />{{ ut('k_e2d53a6d3a6a') }}</button>
            <button class="prd-icon-btn prd-icon-btn--danger" :title="ut('k_4dae790a8338')" :aria-label="ut('k_4dae790a8338')" @click="emit('remove', task)"><Trash2 :size="15" /></button>
          </template>
        </div>
      </div>
    </div>
    <div v-if="filtered.length > pageSize" class="pr-pager-wrap"><PrPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" :unit="ut('k_c5680a85b137')" /></div>
  </section>
</template>

<style scoped>
.pr-server { display: inline-flex; align-items: center; gap: 8px; color: var(--theme-text-secondary); font-size: 12px; white-space: nowrap; }
.pr-server code { padding: 3px 7px; border: 1px solid var(--theme-border); border-radius: 6px; background: var(--theme-input); font-size: 12px; }
.pr-task { cursor: default; }
.pr-task__word { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pr-task .spr-name small .prd-link { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.pr-task .spr-name small span:last-child { flex: none; }
.spr-thumbs :deep(.prd-thumb) { width: 100%; height: 100%; border: 0; border-radius: 0; }
</style>
