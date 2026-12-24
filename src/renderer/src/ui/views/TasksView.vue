<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ChevronRight, ListVideo, Pause, Play, Plus, RefreshCw, XCircle } from 'lucide-vue-next'
import KmPageHead from '@/ui/components/km/KmPageHead.vue'
import KmPager from '@/ui/components/km/KmPager.vue'
import KmStatusFilter from '@/ui/components/km/KmStatusFilter.vue'
import MixTaskThumb from '@/ui/components/production/MixTaskThumb.vue'
import { filterMixTasks, isMixTaskActive, mixTaskMethod, mixTaskPill, shortTime, type MixTask, type MixTaskFilter } from '@/lib/mixTask'
import { ut } from '@/lib/uiText'

type Product = { id: string; name: string; coverImagePath?: string; imageUrl?: string }
type Template = { id: string; name: string }

const PAGE_SIZE = 50

const route = useRoute()
const router = useRouter()
const { t, locale } = useI18n()
const tasks = ref<MixTask[]>([])
const products = ref<Product[]>([])
const templates = ref<Template[]>([])
const stats = ref<{ concurrency: number; pending: number; size: number; paused: boolean } | null>(null)
const wanted = String(route.query.status || '')
const statusFilter = ref<MixTaskFilter>(wanted === 'running' || wanted === 'done' || wanted === 'error' ? wanted : 'all')
const page = ref(1)
const loading = ref(false)

const productMap = computed(() => new Map(products.value.map((item) => [item.id, item])))
const templateNames = computed(() => new Map(templates.value.map((item) => [item.id, item.name])))
const filteredTasks = computed(() => filterMixTasks(tasks.value, statusFilter.value))
const pagedTasks = computed(() => filteredTasks.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE))
const runningCount = computed(() => filterMixTasks(tasks.value, 'running').length)
const statusItems = computed(() => [
  { key: 'all', label: t('common.all'), count: tasks.value.length },
  { key: 'running', label: t('production.tasks.stats.running'), count: runningCount.value, tone: 'running' as const },
  { key: 'done', label: t('production.tasks.stats.done'), count: filterMixTasks(tasks.value, 'done').length, tone: 'done' as const },
  { key: 'error', label: t('production.tasks.stats.failed'), count: filterMixTasks(tasks.value, 'error').length, tone: 'error' as const },
])
watch(statusFilter, () => (page.value = 1))
watch(() => filteredTasks.value.length, (total) => (page.value = Math.min(page.value, Math.max(1, Math.ceil(total / PAGE_SIZE)))))

const resolveProductName = (productId: string) => productMap.value.get(productId)?.name ?? (productId || '-')
const productCover = (productId: string) => productMap.value.get(productId)?.coverImagePath || productMap.value.get(productId)?.imageUrl
const percent = (task: MixTask) => Math.round((task.progress || 0) * 100)
/** 做完的写文件名，没做完的写编号 */
const taskLine = (task: MixTask) => (task.status === 'done' && task.outPath ? task.outPath.split(/[\\/]/).pop()! : ut('k_lay_mix_code', [task.id.slice(0, 8)]))

async function refresh() {
  loading.value = true
  try {
    const [taskRows, productRows, templateRows, queueStats] = await Promise.all([
      window.api.tasks.list(),
      window.api.products.list(),
      window.api.templates.list(),
      window.api.tasks.stats(),
    ])
    tasks.value = taskRows as MixTask[]
    products.value = productRows as Product[]
    templates.value = templateRows as Template[]
    stats.value = queueStats
  } finally {
    loading.value = false
  }
}

async function pause() {
  await window.api.tasks.pause()
  await refresh()
}

async function resume() {
  await window.api.tasks.resume()
  await refresh()
}

async function cancelAll() {
  await window.api.tasks.cancelAll()
  await refresh()
}

function openTask(taskId: string) {
  void router.push(`/production/tasks/${taskId}`)
}

let unsubscribeTaskEvents: (() => void) | null = null

onMounted(() => {
  void refresh()
  // Keep the unsubscribe handle: previously every visit added another listener.
  unsubscribeTaskEvents = window.api.tasks.onEvent(() => {
    void refresh()
  })
})

onUnmounted(() => {
  unsubscribeTaskEvents?.()
  unsubscribeTaskEvents = null
})
</script>

<template>
  <div class="vg-scope vg-page tasks">
    <KmPageHead :title="t('production.tasks.title')" :desc="ut('k_lay_mix_tasks_desc')" :icon="ListVideo">
      <button class="vg-btn km-icon-btn" type="button" :title="t('common.refresh')" :aria-label="t('common.refresh')" :disabled="loading" @click="refresh"><RefreshCw :size="15" :class="{ 'vg-spin': loading }" /></button>
      <button class="vg-btn vg-btn--primary" type="button" @click="router.push('/production/mix')"><Plus :size="15" /> {{ t('production.tasks.create') }}</button>
    </KmPageHead>

    <KmStatusFilter :model-value="statusFilter" :items="statusItems" @update:model-value="statusFilter = $event as MixTaskFilter">
      <span v-if="stats?.paused" class="vg-pill vg-pill--amber">{{ t('production.tasks.status.paused') }}</span>
      <button v-if="stats?.paused" class="vg-btn" type="button" :disabled="!runningCount" @click="resume"><Play :size="14" /> {{ ut('k_lay_mix_resume_all') }}</button>
      <button v-else class="vg-btn" type="button" :disabled="!runningCount" @click="pause"><Pause :size="14" /> {{ ut('k_lay_mix_pause_all') }}</button>
      <button class="vg-btn" type="button" :disabled="!tasks.length" @click="cancelAll"><XCircle :size="14" /> {{ t('production.tasks.cancelAll') }}</button>
    </KmStatusFilter>

    <section class="vg-card vg-card--flush">
      <div v-if="!filteredTasks.length" class="vg-empty">
        <span class="vg-empty__icon"><ListVideo :size="24" /></span>
        <h3>{{ tasks.length ? ut('k_lay_mix_none') : t('production.tasks.emptyTitle') }}</h3>
        <p v-if="!tasks.length">{{ t('production.tasks.emptyDesc') }}</p>
      </div>

      <div v-else class="tasks__table">
        <table class="vg-table">
          <thead>
            <tr>
              <th>{{ t('production.tasks.product') }}</th>
              <th>{{ ut('k_lay_mix_method') }}</th>
              <th>{{ t('production.tasks.progress') }}</th>
              <th>{{ t('production.tasks.createdAt') }}</th>
              <th>{{ t('production.tasks.statusColumn') }}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="task in pagedTasks" :key="task.id" class="tasks__row" tabindex="0" @click="openTask(task.id)" @keydown.enter="openTask(task.id)">
              <td>
                <div class="tasks__cell">
                  <MixTaskThumb :src="productCover(task.productId)" />
                  <span class="vg-list__main">
                    <span class="vg-list__title">{{ resolveProductName(task.productId) }}</span>
                    <span v-if="task.status === 'error' && task.error" class="vg-list__sub tasks__error" :title="task.error">{{ task.error }}</span>
                    <span v-else class="vg-list__sub" :title="task.outPath">{{ taskLine(task) }}</span>
                  </span>
                </div>
              </td>
              <td>{{ mixTaskMethod(task, templateNames) }}</td>
              <td>
                <span v-if="task.status === 'queued'" class="vg-muted">{{ ut('k_lay_mix_waiting') }}</span>
                <span v-else-if="isMixTaskActive(task)" class="vg-progress">
                  <span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${percent(task)}%` }" /></span>
                  <span>{{ percent(task) }}%</span>
                </span>
              </td>
              <td class="vg-num tasks__time">{{ shortTime(task.createdAt, locale) }}</td>
              <td><span class="vg-pill" :class="mixTaskPill(task.status)">{{ t(`production.tasks.status.${task.status}`) }}</span></td>
              <td class="num"><ChevronRight :size="16" class="vg-muted" /></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <KmPager v-model:page="page" :total="filteredTasks.length" :page-size="PAGE_SIZE" />
  </div>
</template>

<style scoped>
.tasks__table { overflow: auto; }
.tasks__row { cursor: pointer; }
.tasks__row:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
.tasks__cell { display: flex; align-items: center; gap: 12px; min-width: 240px; max-width: 460px; }
.tasks__error { color: var(--km-danger); }
.tasks__time { white-space: nowrap; }
.tasks .vg-progress { width: 180px; }
</style>
