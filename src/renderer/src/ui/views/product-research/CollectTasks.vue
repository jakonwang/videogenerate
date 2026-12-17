<script setup lang="ts">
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
  { key: 'all', label: '全部' },
  { key: 'active', label: '执行中' },
  { key: 'failed', label: '失败' },
  { key: 'completed', label: '已完成' },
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
const duration = (task: ProductResearchTask) => (task.startedAt ? `用时 ${formatDuration((task.completedAt || Date.now()) - task.startedAt)}` : '还没开始')

function resetFilters() {
  filter.value = 'all'
  keyword.value = ''
}
</script>

<template>
  <section class="sp-card" data-testid="pr-tasks">
    <PrPageHead :icon="Smartphone" title="手机采集" desc="用手机按关键词采集商品" tone="green">
      <span class="pr-server"><i class="pr-dot" :class="{ 'is-on': onlineDevices > 0 }" />{{ onlineDevices ? `${onlineDevices} 台手机在线` : '没有手机在线' }}</span>
      <button class="prd-btn prd-btn--primary" @click="emit('connect')"><Smartphone :size="15" />连接手机</button>
    </PrPageHead>

    <div class="spr-tools">
      <button v-for="item in filters" :key="item.key" class="sp-chip" :class="{ 'is-on': filter === item.key }" @click="filter = item.key">{{ item.label }} {{ countOf(item.key) }}</button>
      <div class="sp-bar__r">
        <span class="pr-server"><i class="pr-dot" :class="{ 'is-on': snapshot?.serverRunning }" />采集服务{{ snapshot?.serverRunning ? '运行中' : '没启动' }}<code v-if="snapshot?.endpoint" title="手机要和电脑连同一个 Wi-Fi，手动连接时填这个地址">{{ snapshot.endpoint }}</code></span>
        <label v-if="tasks.length" class="prd-search"><Search :size="14" /><input v-model="keyword" class="prd-input prd-input--sm spr-search" placeholder="搜关键词、方案" aria-label="搜索采集任务" /></label>
        <button class="prd-btn prd-btn--outline prd-btn--sm" @click="emit('refresh')"><RefreshCw :size="13" />刷新</button>
      </div>
    </div>

    <div v-if="!tasks.length" class="spr-empty">还没有采集任务。打开一个选品方案，在「商品采集」里勾选搜索词就能开始</div>
    <div v-else-if="!filtered.length" class="spr-empty">没有符合条件的任务 <button class="prd-btn prd-btn--soft prd-btn--sm" @click="resetFilters">看全部</button></div>
    <div v-for="group in groups" :key="group.day" class="spr-group">
      <h4>{{ group.day }}</h4>
      <div v-for="task in group.items" :key="task.id" class="spr-run pr-task" data-testid="pr-task">
        <div class="spr-thumbs">
          <PrThumb v-for="result in thumbs.get(task.id)" :key="result.id" :result="result" />
          <span v-if="!thumbs.get(task.id)" class="spr-thumbs__none"><Smartphone :size="18" /></span>
        </div>
        <div class="spr-name">
          <b><span class="pr-task__word" :title="task.keyword">{{ task.keyword }}</span></b>
          <small><button v-if="schemeName(task)" class="prd-link" :title="`打开方案「${schemeName(task)}」`" @click="emit('openScheme', task.schemeId!)">{{ schemeName(task) }}</button><span v-else>未关联方案</span><span>· {{ task.sort === 'sales' ? '按销量' : '综合排序' }}</span></small>
        </div>
        <div class="spr-result">
          <b :class="`is-${tone(task)}`"><Loader2 v-if="task.status === 'running'" :size="13" class="prd-spin" /><span>{{ TASK_STATUS_LABEL[task.status] }}</span></b>
          <small :title="task.error">已采集 {{ task.collectedCount }} / {{ task.targetCount }} 款{{ task.error ? ` · ${task.error}` : '' }}</small>
          <div v-if="task.status === 'running'" class="spr-progress"><i :style="{ width: `${progress(task)}%` }" /></div>
        </div>
        <div class="spr-when"><span>{{ clockOf(task.createdAt) }}</span><small :title="deviceName(task)">{{ duration(task) }}</small></div>
        <div class="spr-acts">
          <button v-if="isActive(task)" class="prd-btn prd-btn--outline prd-btn--sm" @click="emit('cancel', task)"><X :size="13" />取消</button>
          <template v-else>
            <button v-if="task.status === 'failed' || task.status === 'cancelled'" class="prd-btn prd-btn--soft prd-btn--sm" @click="emit('retry', task)"><RefreshCw :size="13" />重试</button>
            <button class="prd-icon-btn prd-icon-btn--danger" title="删除任务及其采集结果" aria-label="删除任务及其采集结果" @click="emit('remove', task)"><Trash2 :size="15" /></button>
          </template>
        </div>
      </div>
    </div>
    <div v-if="filtered.length > pageSize" class="pr-pager-wrap"><PrPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" unit="个任务" /></div>
  </section>
</template>

<style scoped>
.pr-server { display: inline-flex; align-items: center; gap: 8px; color: var(--theme-text-secondary); font-size: 12px; white-space: nowrap; }
.pr-server code { padding: 3px 7px; border: 1px solid var(--theme-border); border-radius: 6px; background: var(--theme-input); font-size: 11px; }
.pr-task { cursor: default; }
.pr-task__word { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pr-task .spr-name small .prd-link { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.pr-task .spr-name small span:last-child { flex: none; }
.spr-thumbs :deep(.prd-thumb) { width: 100%; height: 100%; border: 0; border-radius: 0; }
</style>
