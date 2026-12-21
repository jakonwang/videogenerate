<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Activity, AlertTriangle, ArrowLeft, Clock, FileOutput, FileText, Film, FolderOpen, Gauge, Layers, RefreshCw, ScrollText, Search, SearchX, Send } from 'lucide-vue-next'
import { localMediaUrl, thumbnailUrl } from '@/lib/localMedia'
import { taskStatusTone } from '@/lib/taskStatus'
import { ut } from '@/lib/uiText'
import type { MixLibraryItem } from '../../../../shared/mixInsights'

type VideoTask = {
  id: string
  createdAt: number
  productId: string
  templateId: string
  outDir: string
  outPath: string
  status: 'queued' | 'running' | 'paused' | 'done' | 'error' | 'skipped' | 'cancelled'
  progress: number
  reportPath?: string
  error?: string
  logs: string[]
  plan?: { totalDurationSec?: number; segments?: unknown[] }
  mix?: { title?: string; formulaName?: string; voiceover?: string }
}

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const task = ref<VideoTask | null>(null)

const progressLabel = computed(() => `${Math.round(Number(task.value?.progress ?? 0) * 100)}%`)
const statusLabel = computed(() => task.value ? t(`production.tasks.status.${task.value.status}`) : '-')

/** 做好的视频：直接看，下一步去发布 */
const finished = computed(() => task.value?.status === 'done' && Boolean(task.value.outPath))
const item = ref<MixLibraryItem | null>(null)
const productName = ref('')
const productCover = ref('')
const videoFailed = ref(false)
const sending = ref(false)
const failure = ref('')
const videoTitle = computed(() => String(task.value?.mix?.title ?? '').replace(/\s+/g, ' ').trim())
const taskCode = computed(() => (task.value ? t('production.detail.taskTitle', { id: task.value.id.slice(0, 8) }) : t('production.detail.notFound')))
const heading = computed(() => (finished.value && (videoTitle.value || productName.value)) || taskCode.value)
const subtitle = computed(() => finished.value
  ? [productName.value, task.value!.mix?.formulaName || ut('k_989512e7de68'), taskCode.value].filter(Boolean).join(' · ')
  : t('production.detail.desc'))
const durationText = computed(() => {
  const s = Math.round(task.value?.plan?.totalDurationSec ?? 0)
  return s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '—'
})

async function publish() {
  if (!item.value || sending.value) return
  sending.value = true
  failure.value = ''
  try {
    // 已经送过的不重复建，直接去看
    if (item.value.publishState === 'none') await window.api.mixStudio.sendToPublish([item.value.id])
    await router.push('/publish')
  } catch (e: any) {
    failure.value = String(e?.message ?? e)
  } finally {
    sending.value = false
  }
}

async function refresh() {
  const taskId = String(route.params.taskId || '').trim()
  const list = (await window.api.tasks.list()) as VideoTask[]
  task.value = list.find((entry) => entry.id === taskId) ?? null
  if (!task.value) return
  const id = task.value.productId
  const product = (((await window.api.products.list()) as Array<{ id: string; name: string; coverImagePath?: string; imageUrl?: string }>) ?? []).find((p) => p.id === id)
  productName.value = product?.name ?? ''
  productCover.value = product?.coverImagePath || product?.imageUrl || ''
  if (finished.value) item.value = (await window.api.mixStudio.library().catch(() => [])).find((entry) => entry.id === taskId) ?? null
}

async function showInFolder(path: string) {
  if (!path) return
  await window.api.shell.showItemInFolder(path)
}

async function openPath(path: string) {
  if (!path) return
  await window.api.shell.openPath(path)
}

// 页面开着时任务有变化就跟着更新，做完直接能看
let stopEvents: (() => void) | undefined
let timer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  void refresh()
  stopEvents = window.api.tasks.onEvent((evt: { type?: string; task?: { id?: string } }) => {
    if (finished.value || timer || (evt?.type !== 'poll' && evt?.task?.id !== String(route.params.taskId || ''))) return
    timer = setTimeout(() => {
      timer = undefined
      void refresh()
    }, 800)
  })
})
onBeforeUnmount(() => {
  stopEvents?.()
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <div class="vg-scope vg-page task-detail">
    <header class="vg-page-head">
      <button class="vg-icon-btn" type="button" :title="t('production.detail.back')" @click="router.push('/production/tasks')">
        <ArrowLeft :size="18" />
      </button>
      <div class="vg-page-head__text">
        <h1>
          {{ heading }}
          <span v-if="task" class="vg-pill vg-pill--dot" :class="`vg-pill--${taskStatusTone(task.status)}`">{{ statusLabel }}</span>
        </h1>
        <p>{{ subtitle }}</p>
      </div>
      <div class="vg-page-head__actions">
        <button class="vg-btn" type="button" @click="router.push('/production/tasks')">{{ t('production.detail.back') }}</button>
      </div>
    </header>

    <template v-if="task && finished">
      <div class="task-done">
        <section class="vg-card">
          <div class="task-done__video">
            <video v-if="!videoFailed" :key="task.id" :src="localMediaUrl(task.outPath)" controls playsinline preload="metadata" data-testid="task-video" @error="videoFailed = true" />
            <p v-else>{{ ut('k_aa9bdc1876af') }}</p>
          </div>
        </section>
        <div class="task-done__side">
          <section class="vg-card">
            <h2 class="task-done__title">{{ ut('k_5b40895d2fa9') }}</h2>
            <p class="vg-muted task-done__say">{{ item ? ut('k_25ced041eeb2') : ut('k_3e535c6e452a') }}</p>
            <div v-if="failure" class="vg-notice vg-notice--danger task-done__say">{{ failure }}</div>
            <div class="vg-row">
              <button v-if="item" class="vg-btn vg-btn--primary" type="button" data-testid="task-publish" :disabled="sending" @click="publish"><Send :size="15" />{{ item.publishState === 'none' ? ut('k_958ddc9bc257') : ut('k_014458e22e75') }}</button>
              <button v-if="item" class="vg-btn" type="button" data-testid="task-library" @click="router.push({ path: '/production/library', query: { open: item.id } })"><Film :size="15" />{{ ut('k_0c20c27afc06') }}</button>
              <button class="vg-btn" type="button" @click="showInFolder(task.outPath)"><FolderOpen :size="15" />{{ ut('k_5ebf32972986') }}</button>
            </div>
          </section>
          <section class="vg-stats task-done__stats">
            <div class="vg-stat"><span class="vg-stat__icon"><Clock :size="17" /></span><span class="vg-stat__body"><span class="vg-stat__label">{{ ut('k_29d0552d2e4c') }}</span><span class="vg-stat__value">{{ durationText }}</span></span></div>
            <div class="vg-stat"><span class="vg-stat__icon"><Layers :size="17" /></span><span class="vg-stat__body"><span class="vg-stat__label">{{ ut('k_5266416dd297') }}</span><span class="vg-stat__value">{{ task.plan?.segments?.length ?? '—' }}</span></span></div>
          </section>
          <section class="vg-card">
            <h3 class="task-done__title">{{ ut('k_2be1fa57c981') }}</h3>
            <dl class="task-done__info">
              <dt>{{ ut('k_4283d1309d51') }}</dt>
              <dd class="task-done__product"><img v-if="productCover" :src="thumbnailUrl(productCover, 80)" alt="" /><b>{{ productName || ut('k_14a393b94e99') }}</b></dd>
              <template v-if="videoTitle"><dt>{{ ut('k_5e3157bf7732') }}</dt><dd>{{ videoTitle }}</dd></template>
              <template v-if="task.mix"><dt>{{ ut('k_2c8bcab9210d') }}</dt><dd>{{ task.mix.voiceover || ut('k_cc4199e3959a') }}</dd></template>
              <dt>{{ ut('k_49deaf7da20d') }}</dt><dd class="vg-muted">{{ task.outPath }}</dd>
            </dl>
          </section>
          <details class="vg-card task-done__log">
            <summary><ScrollText :size="16" /><b>{{ ut('k_a8ce402665f3') }}</b><span class="vg-muted">{{ ut('k_cb3026b94d88', [task.logs.length]) }}</span></summary>
            <button v-if="task.reportPath" class="vg-btn vg-btn--sm" type="button" @click="openPath(task.reportPath)"><FileText :size="14" /> {{ t('production.detail.openReport') }}</button>
            <pre v-for="(log, index) in task.logs" :key="`${task.id}-${index}`" class="task-detail__log">{{ log }}</pre>
          </details>
        </div>
      </div>
    </template>

    <template v-else-if="task">
      <section class="vg-stats">
        <div class="vg-stat">
          <span class="vg-stat__icon"><Activity :size="17" /></span>
          <span class="vg-stat__body"><span class="vg-stat__label">{{ t('production.detail.status') }}</span><span class="vg-stat__value">{{ statusLabel }}</span></span>
        </div>
        <div class="vg-stat">
          <span class="vg-stat__icon vg-stat__icon--blue"><Gauge :size="17" /></span>
          <span class="vg-stat__body">
            <span class="vg-stat__label">{{ t('production.detail.progress') }}</span>
            <span class="vg-stat__value">{{ progressLabel }}</span>
          </span>
        </div>
        <div class="vg-stat task-detail__dir">
          <span class="vg-stat__icon vg-stat__icon--violet"><FolderOpen :size="17" /></span>
          <span class="vg-stat__body">
            <span class="vg-stat__label">{{ t('production.detail.outputDir') }}</span>
            <span class="task-detail__path" :title="task.outDir">{{ task.outDir || '-' }}</span>
          </span>
        </div>
      </section>

      <div v-if="task.error" class="vg-notice vg-notice--danger">
        <AlertTriangle :size="16" />
        <span><b>{{ t('production.detail.error') }}</b><br />{{ task.error }}</span>
      </div>

      <section class="vg-card">
        <div class="vg-card__head">
          <span class="vg-card__title"><FileOutput :size="16" /> {{ t('production.detail.outputDir') }}</span>
          <div class="vg-card__actions">
            <button class="vg-btn vg-btn--sm" type="button" :disabled="!task.outPath" @click="showInFolder(task.outPath)">
              <Search :size="14" /> {{ t('production.detail.locateOutput') }}
            </button>
            <button class="vg-btn vg-btn--sm" type="button" :disabled="!task.reportPath" @click="openPath(task.reportPath || '')">
              <FileText :size="14" /> {{ t('production.detail.openReport') }}
            </button>
            <button class="vg-btn vg-btn--soft vg-btn--sm" type="button" :disabled="!task.outDir" @click="openPath(task.outDir)">
              <FolderOpen :size="14" /> {{ t('production.detail.openOutputDir') }}
            </button>
          </div>
        </div>
        <div class="vg-progress">
          <span class="vg-progress__bar">
            <span class="vg-progress__fill" :class="{ 'vg-progress__fill--fail': task.status === 'error' }" :style="{ width: progressLabel }"></span>
          </span>
          <span>{{ progressLabel }}</span>
        </div>
      </section>

      <section class="vg-card vg-card--flush">
        <div class="vg-card__head">
          <span class="vg-card__title"><ScrollText :size="16" /> {{ t('production.detail.logs') }} <small>{{ task.logs.length }}</small></span>
          <button class="vg-btn vg-btn--sm" type="button" @click="refresh"><RefreshCw :size="14" /> {{ t('common.refresh') }}</button>
        </div>
        <div class="task-detail__logs">
          <div v-if="!task.logs.length" class="vg-empty"><p>{{ t('production.detail.noLogs') }}</p></div>
          <pre v-for="(log, index) in task.logs" :key="`${task.id}-${index}`" class="task-detail__log">{{ log }}</pre>
        </div>
      </section>
    </template>

    <section v-else class="vg-card">
      <div class="vg-empty">
        <span class="vg-empty__icon"><SearchX :size="24" /></span>
        <h3>{{ t('production.detail.notFound') }}</h3>
        <p>{{ t('production.detail.missing') }}</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.task-detail { width: min(1180px, 100%); margin: 0 auto; }
.task-detail .vg-page-head h1 .vg-pill { font-size: 12px; }
.task-detail__dir { grid-column: span 2; }
.task-detail__path { display: block; font-size: 13px; font-weight: 600; color: var(--theme-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.task-detail__logs { max-height: 460px; overflow: auto; margin-top: 12px; padding: 4px 16px 14px; border-top: 1px solid var(--theme-divider); }
.task-detail__log { margin: 0; padding: 7px 0; border-bottom: 1px dashed var(--theme-divider); font: 12px/1.6 ui-monospace, SFMono-Regular, Consolas, monospace; color: var(--theme-text-secondary); white-space: pre-wrap; word-break: break-all; }
.task-detail__log:last-child { border-bottom: 0; }
.task-done { display: grid; grid-template-columns: minmax(240px, 380px) minmax(0, 1fr); gap: 16px; align-items: start; }
.task-done__side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.task-done__video { display: flex; align-items: center; justify-content: center; overflow: hidden; aspect-ratio: 9 / 16; border-radius: var(--km-radius-lg); background: var(--km-canvas); }
.task-done__video video { width: 100%; height: 100%; object-fit: contain; }
.task-done__video p { padding: 20px; color: var(--km-muted); text-align: center; }
.task-done__title { margin: 0 0 6px; color: var(--km-text); font-size: 16px; }
.task-done__say { margin: 0 0 14px; }
.task-done__stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.task-done__info { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 8px 12px; margin: 0; }
.task-done__info dt { color: var(--km-muted); }
.task-done__info dd { margin: 0; color: var(--km-text); overflow-wrap: anywhere; }
.task-done__product { display: flex; align-items: center; gap: 10px; }
.task-done__product img { width: 44px; height: 44px; border-radius: var(--km-radius-md); object-fit: cover; }
.task-done__log summary { display: flex; align-items: center; gap: 8px; color: var(--km-text); cursor: pointer; }
.task-done__log[open] summary { margin-bottom: 10px; }
@media (max-width: 860px) { .task-done { grid-template-columns: 1fr; } }
</style>
