<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import {
  Captions,
  FileImage,
  FileJson,
  FolderOpen,
  Images,
  Logs,
  Move,
  Pause,
  Play,
  RefreshCcw,
  ScanLine,
  EyeOff,
  Trash2,
  Undo2,
} from 'lucide-vue-next'
import type { LivePhotoItem } from './types'
import { livePhotoProgress, pasteReplaceSteps, useNow } from './progress'
import { useProgressText } from './useProgressText'
import KmMenu from '@/ui/components/km/KmMenu.vue'
import VideoTaskCard from '@/ui/components/VideoTaskCard.vue'
import { vNeed } from '@/lib/teamNeed'

/**
 * 一条图生视频任务：把进度翻成状态、一句话和当下最该点的那个操作，其余操作收进「更多」菜单。
 * 长什么样在 VideoTaskCard（和 Muse创意室共用）。
 */
export type LivePhotoCardAction =
  | 'select' | 'details' | 'play' | 'retry' | 'retryImage' | 'continueVideo' | 'region' | 'placement' | 'pickStill' | 'resume' | 'pause'
  | 'logs' | 'subtitle' | 'revertSubtitle' | 'reveal' | 'metadata' | 'mixExclude' | 'delete'

export type LivePhotoCardCaps = {
  thumb: string
  /** 没有画面时用商品图垫着 */
  productThumb?: string
  hasVideo: boolean
  hasSubtitle: boolean
  hasAppliedSubtitle: boolean
  hasMetadata: boolean
  canRegion: boolean
  /** 贴真实商品：可以打开「调整摆放」 */
  canPlacement?: boolean
  /** 贴真实商品：融合出了几张图，可以打开「挑图」 */
  canPickStill?: boolean
  canRetryImage: boolean
  canContinueVideo: boolean
  subtitleBusy?: boolean
  /** 有成片、挂了商品：可以拿去批量混剪，也可以标「不像原款」 */
  canMix?: boolean
}

const props = defineProps<{ item: LivePhotoItem; caps: LivePhotoCardCaps; selected: boolean; list?: boolean; time: string }>()
const emit = defineEmits<{ action: [name: LivePhotoCardAction] }>()
const text = useProgressText()
const { t } = text
const now = useNow()
const broken = ref<string[]>([])
const thumb = computed(() => [props.caps.thumb, props.caps.productThumb].find((src) => src && !broken.value.includes(src)) || '')
watch(() => props.caps.thumb, () => { broken.value = [] })

const p = computed(() => livePhotoProgress(props.item))
const title = computed(() => props.item.sourceShotLabel || props.item.productSnapshot?.name || props.item.id)
const sub = computed(() => {
  const kind = props.item.replaceMode === 'hit' ? ut('k_hit_method_hit') : t(`lpTask.detail.kind.${props.item.sourceType}`)
  const name = props.item.sourceType === 'clone_shot' ? props.item.sourceProjectTitle : props.item.productSnapshot?.name
  return name && name !== title.value ? `${kind} · ${name}` : kind
})
const tone = computed(() => {
  const state = p.value.state
  // 等你动手的和「在做」分开颜色
  if (props.item.awaitingStillPick || props.item.awaitingPlacement) return 'warning'
  if (props.item.heldForNextBatch || props.item.waitingShot) return 'neutral'
  if (state === 'done') return 'success'
  if (state === 'failed') return 'danger'
  if (state === 'retrying' || state === 'paused' || p.value.phase === 'queued') return 'warning'
  return state === 'running' || state === 'waiting' ? 'info' : 'neutral'
})
const pasteSteps = computed(() => (props.item.packagingStatus === 'completed' ? null : pasteReplaceSteps(props.item)))
const stateText = computed(() => (props.item.heldForNextBatch ? ut('k_held_state') : props.item.waitingShot ? ut('k_hit_waiting_state') : props.item.awaitingStillPick ? ut('k_506de8d2ad88') : props.item.awaitingPlacement ? ut('k_f56725dc37b8') : text.stateLabel(p.value)))
/** 软件看过，发现视频有明显问题（拿不准的不提醒；用户点「恢复」后也不再提醒） */
const checkProblem = computed(() => {
  const check = props.item.mixCheck
  if (props.item.packagingStatus !== 'completed' || props.item.mixExcluded === false || !check || check.same) return ''
  if (props.item.mixExcluded) return ut('k_lp_video_check_bad', [check.reason])
  // 后半段才坏：混剪会自动只用前面，直接发布的要剪掉后面
  return check.confidence >= 0.7 && check.goodUntilSec ? ut('k_lp_video_check_tail', [Math.floor(check.goodUntilSec * 10) / 10, check.reason]) : ''
})
/** 卡片上平时不写这一行，有问题才写；列表里位置够，写上在等什么、什么时候做好 */
const line = computed(() => {
  const progress = p.value
  if (progress.failure && !props.item.awaitingStillPick && !props.item.awaitingPlacement && !props.item.waitingShot) {
    const reason = text.failureLabel(progress)
    return progress.state === 'retrying' ? `${reason} · ${text.nextLabel(progress)}` : reason
  }
  if (checkProblem.value) return checkProblem.value
  if (!props.list) return ''
  if (props.item.waitingShot) return ut('k_hit_waiting_line')
  if (props.item.awaitingStillPick) return ut('k_74bfabe29694', [props.item.stillCandidates?.length || 0])
  if (props.item.awaitingPlacement) return ut('k_91c981054433')
  if (progress.state === 'done') return props.item.hitCut ? ut('k_hit_cut_done') : props.time
  return ''
})
const lineTone = computed(() => (!line.value ? undefined : p.value.failure ? (p.value.state === 'failed' ? 'danger' : 'warning') : checkProblem.value ? 'warning' : undefined))
/** 右边的小字：在做的写等了多久，做好的写时长 */
const note = computed(() => {
  const progress = p.value
  if (progress.state === 'running' || progress.state === 'waiting') {
    if (!progress.startedAt) return ''
    const waited = text.duration(now.value - progress.startedAt)
    return props.list ? t('lpTask.waited', { d: waited }) : waited
  }
  if (progress.state !== 'done') return ''
  return props.item.videoDurationSec ? ut('k_186d77cad7f8', [Math.round(props.item.videoDurationSec)]) : props.list ? '' : props.time
})

const noteTip = computed(() => (note.value && !props.list && p.value.state !== 'done' ? t('lpTask.waited', { d: note.value }) : ''))

/** 当下最该点的那一个 */
const primary = computed<{ action: LivePhotoCardAction; label: string } | null>(() => {
  const progress = p.value
  if (props.caps.canContinueVideo) return { action: 'continueVideo', label: t('lpTask.action.continueVideo') }
  if (props.caps.canRetryImage) return { action: 'retryImage', label: t('lpTask.action.retryImage') }
  if (props.item.awaitingStillPick && props.caps.canPickStill) return { action: 'pickStill', label: ut('k_919d5fc558d2') }
  if (props.item.awaitingPlacement && props.caps.canPlacement) return { action: 'placement', label: ut('k_f893d4d9bb7e') }
  if (props.item.waitingShot || progress.state === 'done') return null
  if (progress.next === 'region' && props.caps.canRegion) return { action: 'region', label: t('lpTask.action.region') }
  if (progress.state === 'paused') return { action: 'resume', label: t('lpTask.action.resume') }
  if (progress.state === 'failed') return { action: 'retry', label: t('lpTask.action.retry') }
  return null
})
const isPrimary = (action: LivePhotoCardAction) => primary.value?.action === action
/** 进度条只在进行中显示，完成后移除（规范 11）；贴真实商品有自己的几步 */
const steps = computed(() => (p.value.state === 'done' ? [] : pasteSteps.value?.map((step) => ({ state: step.state, title: step.label })) ?? p.value.steps.map((step) => ({ state: step.state, title: t(`lpTask.step.${step.key}`) }))))

const processing = computed(() => props.item.packagingStatus === 'processing')
const menu = computed(() =>
  [
    { action: 'details' as const, label: t('lpTask.action.details'), icon: FileImage, show: true },
    { action: 'retryImage' as const, label: t('lpTask.action.retryImage'), icon: RefreshCcw, show: props.caps.canRetryImage && !isPrimary('retryImage'), disabled: processing.value },
    { action: 'logs' as const, label: t('lpTask.action.logs'), icon: Logs, show: true },
    { action: 'play' as const, label: t('lpTask.action.play'), icon: Play, show: props.caps.hasVideo, testid: `live-photo-preview-${props.item.id}` },
    { action: 'subtitle' as const, label: t('lpTask.action.subtitle'), icon: Captions, show: props.caps.hasVideo },
    { action: 'revertSubtitle' as const, label: t('lpTask.action.revertSubtitle'), icon: Undo2, show: props.caps.hasAppliedSubtitle, disabled: props.caps.subtitleBusy },
    { action: 'reveal' as const, label: t('lpTask.action.reveal'), icon: FolderOpen, show: props.caps.hasVideo, testid: `live-photo-reveal-${props.item.id}` },
    { action: 'metadata' as const, label: t('lpTask.action.metadata'), icon: FileJson, show: props.caps.hasMetadata, testid: `live-photo-metadata-${props.item.id}` },
    { action: 'pickStill' as const, label: ut('k_5b14da148295'), icon: Images, show: Boolean(props.caps.canPickStill) && !isPrimary('pickStill'), testid: `live-photo-pick-still-${props.item.id}` },
    { action: 'placement' as const, label: ut('k_f893d4d9bb7e'), icon: Move, show: Boolean(props.caps.canPlacement) && !isPrimary('placement'), testid: `live-photo-placement-${props.item.id}` },
    { action: 'region' as const, label: t('lpTask.action.region'), icon: ScanLine, show: props.caps.canRegion && !isPrimary('region'), testid: `live-photo-region-${props.item.id}` },
    { action: 'retry' as const, label: t('lpTask.action.regenerate'), icon: RefreshCcw, show: !isPrimary('retry'), disabled: processing.value, testid: `live-photo-retry-${props.item.id}` },
    {
      action: (props.item.autoFlowStatus?.paused ? 'resume' : 'pause') as LivePhotoCardAction,
      label: props.item.autoFlowStatus?.paused ? t('lpTask.action.resume') : t('lpTask.action.pause'),
      icon: props.item.autoFlowStatus?.paused ? Play : Pause,
      show: props.item.packagingStatus !== 'completed' && !isPrimary('resume'),
    },
    {
      action: 'mixExclude' as const,
      label: props.item.mixExcluded ? ut('k_946e6ca6c16f') : ut('k_c8bf5fecd332'),
      icon: props.item.mixExcluded ? Undo2 : EyeOff,
      show: Boolean(props.caps.canMix),
      testid: `live-photo-mix-exclude-${props.item.id}`,
    },
  ].filter((entry) => entry.show),
)

const run = (action: LivePhotoCardAction) => emit('action', action)
</script>

<template>
  <VideoTaskCard
    :data-testid="`live-photo-item-${item.id}`"
    :title="title"
    :sub="sub"
    :thumb="thumb"
    :playable="caps.hasVideo"
    :tone="tone"
    :state="stateText"
    :note="note"
    :note-tip="noteTip"
    :line="line"
    :line-tone="lineTone"
    :line-tip="p.failure?.detail"
    :steps="steps"
    :action="primary ? { label: primary.label, testid: primary.action === 'retry' || primary.action === 'retryImage' ? `live-photo-retry-${item.id}` : undefined, disabled: (primary.action === 'retry' || primary.action === 'retryImage') && processing } : undefined"
    :selected="selected"
    :list="list"
    :muted="caps.canMix && item.mixExcluded"
    :labels="{ select: t('lpTask.action.select'), open: caps.hasVideo ? t('lpTask.action.play') : t('lpTask.action.details'), detail: t('lpTask.action.details') }"
    :check-testid="`live-photo-select-${item.id}`"
    :detail-testid="`live-photo-details-${item.id}`"
    @open="run(caps.hasVideo ? 'play' : 'details')"
    @detail="run('details')"
    @select="run('select')"
    @action="primary && run(primary.action)"
    @broken="broken.push(thumb)"
  >
    <template #marks>
      <span v-if="caps.canMix && item.mixExcluded" class="km-tag" :title="item.mixCheck && !item.mixCheck.same ? ut('k_bf03e3fc2fea', [item.mixCheck.reason]) : ut('k_04238ba49f74')">{{ ut('k_a3e5c2a6e885') }}</span>
      <span v-if="item.shotGroup" class="km-tag" :title="ut('k_shot_group_badge_tip')">{{ ut(`k_shot_${item.shotGroup.key}`) }}</span>
      <span v-if="caps.hasSubtitle" class="km-tag">{{ t('lpTask.detail.withSubtitle') }}</span>
    </template>
    <template #menu>
      <KmMenu sm up :testid="`live-photo-more-${item.id}`">
        <button v-for="entry in menu" :key="entry.action" type="button" role="menuitem" :data-testid="entry.testid" :disabled="entry.disabled" @click="run(entry.action)">
          <component :is="entry.icon" :size="14" />{{ entry.label }}
        </button>
        <button v-need="['create','exportDelete']" type="button" role="menuitem" class="danger" :data-testid="`live-photo-remove-${item.id}`" @click="run('delete')"><Trash2 :size="14" />{{ t('lpTask.action.delete') }}</button>
      </KmMenu>
    </template>
  </VideoTaskCard>
</template>
