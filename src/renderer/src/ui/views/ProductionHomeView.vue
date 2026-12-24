<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ChevronRight, ListVideo, Plus, Scissors } from 'lucide-vue-next'
import KmPageHead from '@/ui/components/km/KmPageHead.vue'
import KmStatusFilter from '@/ui/components/km/KmStatusFilter.vue'
import MixTaskThumb from '@/ui/components/production/MixTaskThumb.vue'
import UiSkeleton from '@/ui/components/UiSkeleton.vue'
import { filterMixTasks, isMixTaskActive, mixTaskMethod, mixTaskPill, shortTime, type MixTask, type MixTaskFilter } from '@/lib/mixTask'
import { ut } from '@/lib/uiText'

type Product = { id: string; name: string; coverImagePath?: string; imageUrl?: string }

const RECENT = 6
const FAILED = 3

const router = useRouter()
const { t, locale } = useI18n()
const tasks = ref<MixTask[]>([])
const products = ref<Product[]>([])
const templates = ref<Array<{ id: string; name: string }>>([])
const filter = ref<MixTaskFilter>('all')
// 第一次读到之前先放骨架，不然 0 看着像真数字
const ready = ref(false)

const productMap = computed(() => new Map(products.value.map((p) => [p.id, p])))
const templateNames = computed(() => new Map(templates.value.map((item) => [item.id, item.name])))
const statusItems = computed(() => [
  { key: 'all', label: ut('k_lay_mix_all_tasks'), count: tasks.value.length },
  { key: 'running', label: t('production.tasks.stats.running'), count: filterMixTasks(tasks.value, 'running').length, tone: 'running' as const },
  { key: 'done', label: t('production.tasks.stats.done'), count: filterMixTasks(tasks.value, 'done').length, tone: 'done' as const },
  { key: 'error', label: t('production.tasks.stats.failed'), count: filterMixTasks(tasks.value, 'error').length, tone: 'error' as const },
])
/** 要处理的在前：看全部时，失败的单独放在最近任务上面 */
const failedTasks = computed(() => (filter.value === 'all' ? filterMixTasks(tasks.value, 'error') : []))
const recentTasks = computed(() => (filter.value === 'all' ? tasks.value.filter((task) => task.status !== 'error') : filterMixTasks(tasks.value, filter.value)).slice(0, RECENT))
const recentTitle = computed(() => (filter.value === 'all' ? t('production.home.recent.title') : statusItems.value.find((item) => item.key === filter.value)!.label))

const productName = (id: string) => productMap.value.get(id)?.name || id || '-'
const productCover = (id: string) => productMap.value.get(id)?.coverImagePath || productMap.value.get(id)?.imageUrl
const percent = (task: MixTask) => Math.round((task.progress || 0) * 100)
const openTask = (id: string) => void router.push(`/production/tasks/${id}`)
const openTasks = (status?: MixTaskFilter) => void router.push({ path: '/production/tasks', query: status && status !== 'all' ? { status } : {} })

async function refresh() {
  try {
    const [taskRows, productRows, templateRows] = await Promise.all([window.api.tasks.list(), window.api.products.list(), window.api.templates.list()])
    tasks.value = (taskRows as MixTask[]) ?? []
    products.value = (productRows as Product[]) ?? []
    templates.value = (templateRows as Array<{ id: string; name: string }>) ?? []
  } finally {
    ready.value = true
  }
}

// 开着页面时进度跟着走，不用手动刷新
let stopEvents: (() => void) | undefined
let timer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  void refresh()
  stopEvents = window.api.tasks.onEvent(() => {
    if (timer) return
    timer = setTimeout(async () => {
      tasks.value = ((await window.api.tasks.list()) as MixTask[]) ?? []
      timer = undefined
    }, 800)
  })
})
onBeforeUnmount(() => {
  stopEvents?.()
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <div class="vg-scope vg-page prod-home">
    <KmPageHead :title="t('production.home.title')" :desc="ut('k_lay_mix_home_desc')" :icon="Scissors">
      <button class="vg-btn vg-btn--primary" type="button" @click="router.push('/production/mix')"><Plus :size="15" /> {{ t('production.home.entries.create.title') }}</button>
    </KmPageHead>

    <UiSkeleton v-if="!ready" variant="list" :count="6" media />
    <template v-else>
      <KmStatusFilter :model-value="filter" :items="statusItems" @update:model-value="filter = $event as MixTaskFilter">
        <button class="vg-btn vg-btn--ghost prod-home__tpl" type="button" @click="router.push('/templates')">{{ ut('k_lay_mix_tpl_count', [templates.length]) }}<ChevronRight :size="14" /></button>
      </KmStatusFilter>

      <section v-if="failedTasks.length" class="vg-card vg-card--flush" data-testid="production-failed">
        <header class="prod-home__head">
          <b class="vg-card__title">{{ ut('k_lay_mix_failed') }}</b><span class="vg-count">{{ failedTasks.length }}</span>
          <button v-if="failedTasks.length > FAILED" class="vg-btn vg-btn--sm" type="button" @click="openTasks('error')">{{ ut('k_lay_mix_see_all', [failedTasks.length]) }}<ChevronRight :size="14" /></button>
        </header>
        <div v-for="task in failedTasks.slice(0, FAILED)" :key="task.id" class="km-todo">
          <MixTaskThumb :src="productCover(task.productId)" />
          <span class="vg-list__main">
            <span class="vg-list__title">{{ productName(task.productId) }}</span>
            <span class="vg-list__sub prod-home__why" :title="task.error">{{ task.error || mixTaskMethod(task, templateNames) }}</span>
          </span>
          <span class="prod-home__time vg-num">{{ shortTime(task.createdAt, locale) }}</span>
          <button class="vg-btn vg-btn--sm" type="button" @click="openTask(task.id)">{{ ut('k_lay_mix_view') }}</button>
        </div>
      </section>

      <section class="vg-card vg-card--flush">
        <header class="prod-home__head">
          <b class="vg-card__title">{{ recentTitle }}</b><small v-if="recentTasks.length" class="vg-muted">{{ ut('k_lay_mix_latest', [recentTasks.length]) }}</small>
          <button class="vg-btn vg-btn--sm" type="button" @click="openTasks(filter)">{{ ut('k_lay_mix_all_tasks') }}<ChevronRight :size="14" /></button>
        </header>
        <button v-for="task in recentTasks" :key="task.id" class="km-todo prod-home__row" type="button" @click="openTask(task.id)">
          <MixTaskThumb :src="productCover(task.productId)" />
          <span class="vg-list__main">
            <span class="vg-list__title">{{ productName(task.productId) }}</span>
            <span class="vg-list__sub" :class="{ 'prod-home__why': task.status === 'error' }">{{ (task.status === 'error' && task.error) || mixTaskMethod(task, templateNames) }}</span>
          </span>
          <span v-if="isMixTaskActive(task) && task.status !== 'queued'" class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${percent(task)}%` }" /></span><span>{{ percent(task) }}%</span></span>
          <span class="prod-home__time vg-num">{{ shortTime(task.createdAt, locale) }}</span>
          <span class="prod-home__state"><span class="vg-pill" :class="mixTaskPill(task.status)">{{ t(`production.tasks.status.${task.status}`) }}</span></span>
          <ChevronRight :size="16" class="vg-muted" />
        </button>
        <div v-if="!recentTasks.length" class="vg-empty prod-home__empty">
          <span class="vg-empty__icon"><ListVideo :size="24" /></span>
          <p>{{ tasks.length ? ut('k_lay_mix_none') : t('production.home.recent.empty') }}</p>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.prod-home__head { display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 8px 16px; }
.prod-home__head > .vg-btn { margin-left: auto; }
.prod-home__tpl { color: var(--km-brand-text); }
.prod-home__row { width: 100%; border-width: 1px 0 0; background: none; color: var(--km-text); font: inherit; text-align: left; cursor: pointer; }
.prod-home__row:hover { background: var(--km-hover); }
.prod-home__row:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
.prod-home__row > svg { flex-shrink: 0; }
.prod-home__why { color: var(--km-danger); }
.prod-home .vg-progress { width: 170px; flex-shrink: 0; }
.prod-home__time { min-width: 92px; color: var(--km-muted); font-size: 13px; text-align: right; white-space: nowrap; }
.prod-home__state { min-width: 64px; text-align: right; }
.prod-home__empty { border-top: 1px solid var(--km-line); }
</style>
