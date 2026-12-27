<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vNeed } from '@/lib/teamNeed'
import { useRouter } from 'vue-router'
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  Inbox,
  Keyboard,
  RefreshCcw,
  RotateCcw,
  SendHorizontal,
  Sparkles,
  TriangleAlert,
  Trash2,
  Undo2,
} from 'lucide-vue-next'
import KmPageHead from '@/ui/components/km/KmPageHead.vue'
import TeamRequests from '@/ui/components/team/TeamRequests.vue'
import KmTabs from '@/ui/components/km/KmTabs.vue'
import UiSkeleton from '@/ui/components/UiSkeleton.vue'
import { askConfirm } from '@/lib/askUser'
import { localMediaUrl, thumbnailUrl } from '@/lib/localMedia'
import { ut } from '@/lib/uiText'
import { useAiProducerStore } from '@/stores/aiProducer'
import { useContentHubChanges } from '@/composables/useContentHubChanges'

type Decision = 'pending' | 'approved' | 'daily' | 'redo' | 'discarded'
type ReviewItem = {
  ref: string
  line: 'clone' | 'creative' | 'muse' | 'livephoto'
  title: string
  productId?: string
  productName?: string
  mediaPath?: string
  previewPath?: string
  /** 商品图：没有封面时垫着 */
  productCover?: string
  route: string
  updatedAt: number
  /** 成片检查没过的原因 */
  error?: string
  review: { decision: Decision; reason?: string; note?: string; decidedAt?: number; claude?: { ok: boolean; look?: boolean; why: string } }
}

const REDO_REASONS = ['product_mismatch', 'weird_motion', 'blurry', 'bad_composition', 'off_brand', 'subtitle_issue', 'other'] as const

const { t, locale } = useI18n()
const router = useRouter()
const ai = useAiProducerStore()

/** 日常发（不挂车）由这台电脑排，网页上不出现 */
const canDaily = /Electron/i.test(navigator.userAgent)
const TABS: Decision[] = canDaily ? ['pending', 'approved', 'daily', 'redo', 'discarded'] : ['pending', 'approved', 'redo', 'discarded']
const decision = ref<Decision>('pending')
const tabItems = computed(() => TABS.map((key) => ({ key, label: t(`ai.inbox.tabs.${key}`), count: counts.value[key] })))
const line = ref<'' | ReviewItem['line']>('')
const rows = ref<ReviewItem[]>([])
const counts = ref<Record<Decision, number>>({ pending: 0, approved: 0, daily: 0, redo: 0, discarded: 0 })
const currentRef = ref('')
const loading = ref(false)
// The first load shows a skeleton, so the "nothing to review" message never flashes before the list arrives.
const ready = ref(false)
const busy = ref(false)
/** 重做原因给谁填：正在看的这条，还是勾选的这些 */
const redoFor = ref<'' | 'one' | 'many'>('')
const redoReason = ref<(typeof REDO_REASONS)[number]>('product_mismatch')
const redoNote = ref('')
/** 每次操作一组，批量的一次撤回 */
const lastDecided = ref<string[][]>([])
const picked = ref(new Set<string>())
const progress = ref<{ done: number; total: number } | null>(null)
const shortcutsOpen = ref(false)
const toast = ref('')

/** 按款分组：款按款号排（来了新片也不会乱跳），没关联商品的放最后；款里照时间顺序 */
const groups = computed(() => {
  const map = new Map<string, { key: string; name: string; items: ReviewItem[] }>()
  for (const item of rows.value) {
    const key = item.productId || ''
    if (!map.has(key)) map.set(key, { key, name: item.productName || item.productId || t('ai.inbox.noProduct'), items: [] })
    map.get(key)!.items.push(item)
  }
  return [...map.values()].sort((a, b) => Number(!a.key) - Number(!b.key) || a.name.localeCompare(b.name, undefined, { numeric: true }))
})
const items = computed(() => groups.value.flatMap((group) => group.items))
const index = computed(() => Math.max(0, items.value.findIndex((item) => item.ref === currentRef.value)))
const current = computed(() => items.value[index.value] || null)
const isVideo = computed(() => /\.(mp4|mov|webm|mkv|m4v)$/i.test(current.value?.mediaPath || ''))

/** 没过检查、Claude 说有问题或拿不准的：标出来，全选时不带上 */
/** 打不开的封面和视频：换成占位，不留破图或一块黑 */
const broken = ref(new Set<string>())
const markBroken = (path?: string) => { if (path) broken.value = new Set(broken.value).add(path) }
const coverOf = (item: ReviewItem) => [item.previewPath, item.productCover].find((path) => path && !broken.value.has(path)) || ''
const playable = computed(() => Boolean(current.value?.mediaPath) && !broken.value.has(current.value!.mediaPath!))
const hasProblem = (item: ReviewItem) => Boolean(item.error) || item.review.claude?.ok === false
const good = computed(() => items.value.filter((item) => !hasProblem(item)))
const pickedItems = computed(() => items.value.filter((item) => picked.value.has(item.ref)))
const allPicked = (list: ReviewItem[]) => list.length > 0 && list.every((item) => picked.value.has(item.ref))
const somePicked = (list: ReviewItem[]) => list.some((item) => picked.value.has(item.ref))
function togglePick(list: ReviewItem[]) {
  const next = new Set(picked.value)
  const on = !list.every((item) => next.has(item.ref))
  for (const item of list) next[on ? 'add' : 'delete'](item.ref)
  picked.value = next
}
/** 整款勾选只带没问题的；全是有问题的那款要自己一条条勾 */
const groupGood = (list: ReviewItem[]) => list.filter((item) => !hasProblem(item))
/** 已经有勾上的（含你自己勾的有问题的）就是取消 */
function toggleAll(list: ReviewItem[]) {
  if (allPicked(groupGood(list))) {
    const next = new Set(picked.value)
    for (const item of list) next.delete(item.ref)
    picked.value = next
  } else togglePick(groupGood(list).filter((item) => !picked.value.has(item.ref)))
}

/** 停下来看过的（不是一闪而过）：批量通过时说清楚有几条没看过 */
const seen = new Set<string>()
let seenTimer = 0
watch(currentRef, (ref) => {
  window.clearTimeout(seenTimer)
  seenTimer = window.setTimeout(() => seen.add(ref), 1500)
})

/** 正在审的时候不动列表：审完自己会重读 */
const changes = useContentHubChanges(['reviews'], () => { if (!busy.value) return load() })

let loadId = 0
async function load() {
  const id = ++loadId
  // 这次就读最新的，前面攒着的通知（包括自己刚点的这一下）不用再刷一遍
  changes.clear()
  loading.value = true
  try {
    const [nextRows, nextCounts] = await Promise.all([
      window.api.contentHub.listReviews({ decision: decision.value, ...(line.value ? { line: line.value } : {}) }),
      window.api.contentHub.reviewCounts(),
    ])
    // 等结果的时候你又点了一条：这份已经旧了，用后面那次的
    if (id !== loadId) return
    const at = index.value
    rows.value = nextRows as ReviewItem[]
    counts.value = nextCounts as Record<Decision, number>
    stayAt(at)
  } finally {
    if (id === loadId) loading.value = false
    ready.value = true
  }
}

/** 列表变了：还在看的那条不动；它没了就看顶上来的下一条，到底了回到第一条 */
function stayAt(at: number) {
  const refs = new Set(items.value.map((item) => item.ref))
  picked.value = new Set([...picked.value].filter((ref) => refs.has(ref)))
  if (!refs.has(currentRef.value)) currentRef.value = (items.value[at] || items.value[0])?.ref || ''
}

function dropRows(refs: string[], next: Decision) {
  const at = index.value
  // 正在看的也被处理了：它前面少了几条，位置要跟着往前
  const before = items.value.slice(0, at).filter((item) => refs.includes(item.ref)).length
  counts.value = { ...counts.value, [decision.value]: Math.max(0, counts.value[decision.value] - refs.length), [next]: counts.value[next] + refs.length }
  rows.value = rows.value.filter((item) => !refs.includes(item.ref))
  stayAt(at - before)
}

function flash(text: string) {
  toast.value = text
  window.setTimeout(() => {
    if (toast.value === text) toast.value = ''
  }, 2600)
}

const reasonOf = (error: unknown) => String((error as Error)?.message || error).replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^Error:\s*/, '')

async function decide(next: Exclude<Decision, 'pending'>, reason?: string, note?: string) {
  const item = current.value
  if (!item || busy.value) return
  busy.value = true
  loadId += 1
  try {
    await window.api.contentHub.decideReview({ ref: item.ref, decision: next, reason, note })
    lastDecided.value = [[item.ref], ...lastDecided.value].slice(0, 20)
    flash(t(`ai.inbox.decided.${next}`))
    redoFor.value = ''
    redoNote.value = ''
    dropRows([item.ref], next)
  } catch (error) {
    flash(reasonOf(error))
  } finally {
    busy.value = false
    void load()
  }
}

async function decideMany(next: Exclude<Decision, 'pending'>, reason?: string, note?: string) {
  const list = pickedItems.value
  if (!list.length || busy.value) return
  const unseen = list.filter((item) => !seen.has(item.ref)).length
  const problems = list.filter(hasProblem).length
  if (next !== 'redo') {
    const text = [
      next === 'approved' && problems ? t('ai.inbox.bulk.hasProblem', { count: problems }) : '',
      next === 'approved' && unseen ? t('ai.inbox.bulk.unseen', { count: unseen }) : '',
      t(`ai.inbox.bulk.${next}Hint`),
    ].filter(Boolean).join('\n')
    if (!(await askConfirm(text, { title: t(`ai.inbox.bulk.${next}Title`, { count: list.length }), ok: t(`ai.inbox.${next === 'approved' ? 'approve' : next === 'daily' ? 'daily' : 'discard'}`), danger: next === 'discarded' }))) return
    if (busy.value) return
  }
  busy.value = true
  loadId += 1
  progress.value = { done: 0, total: list.length }
  const done: string[] = []
  let failed = ''
  let failures = 0
  for (const item of list) {
    // 没点开看过的记一笔：不算进「你亲自看过」的合格率
    const input = { ref: item.ref, decision: next, reason, note, unseen: !seen.has(item.ref) }
    try {
      await window.api.contentHub.decideReview(input)
      done.push(item.ref)
    } catch (error) {
      failures += 1
      failed ||= reasonOf(error)
    }
    progress.value = { done: done.length + failures, total: list.length }
  }
  if (done.length) lastDecided.value = [done, ...lastDecided.value].slice(0, 20)
  dropRows(done, next)
  progress.value = null
  redoFor.value = ''
  redoNote.value = ''
  busy.value = false
  flash([done.length ? t(`ai.inbox.bulk.${next}Done`, { count: done.length }) : '', failures ? t('ai.inbox.bulk.failed', { count: failures, reason: failed }) : ''].filter(Boolean).join(' · '))
  void load()
}
const confirmRedo = () => (redoFor.value === 'many' ? decideMany : decide)('redo', redoReason.value, redoNote.value)

async function undo() {
  const refs = lastDecided.value[0]
  if (!refs || busy.value) return
  busy.value = true
  try {
    for (const ref of refs) await window.api.contentHub.reopenReview(ref)
    lastDecided.value = lastDecided.value.slice(1)
    flash(t('ai.inbox.undone'))
  } catch (error) {
    flash(reasonOf(error))
  } finally {
    busy.value = false
    void load()
  }
}

/** 没过的、丢掉的找回来：回到待审核重新定，不会自己发出去 */
async function restore(item: ReviewItem) {
  if (busy.value) return
  busy.value = true
  loadId += 1
  try {
    await window.api.contentHub.reopenReview(item.ref)
    dropRows([item.ref], 'pending')
    flash(t('ai.inbox.restored'))
  } catch (error) {
    flash(reasonOf(error))
  } finally {
    busy.value = false
    void load()
  }
}

function move(delta: number) {
  if (!items.value.length) return
  currentRef.value = items.value[(index.value + delta + items.value.length) % items.value.length]!.ref
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) && (target as HTMLInputElement).type !== 'checkbox') return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const key = event.key.toLowerCase()
  // 按住不放不能一路通过下去
  if (event.repeat && !key.startsWith('arrow')) return
  if (key === 'arrowright' || key === 'j') move(1)
  else if (key === 'arrowleft' || key === 'k') move(-1)
  else if (decision.value === 'pending' && key === 'a') void decide('approved')
  else if (decision.value === 'pending' && key === 'r') redoFor.value = 'one'
  else if (canDaily && decision.value === 'pending' && key === 'n') void decide('daily')
  else if (decision.value === 'pending' && key === 'd') void decide('discarded')
  else if (decision.value === 'pending' && key === 'x' && current.value) togglePick([current.value])
  else if (key === 'z') void undo()
  else if (key === '?') shortcutsOpen.value = !shortcutsOpen.value
  else if (key === 'escape') redoFor.value = ''
  else return
  event.preventDefault()
}

function convertToLivePhoto(item: ReviewItem) {
  void ai.open({
    fresh: true,
    send: true,
    prompt: t('ai.inbox.toLivePhotoPrompt', { title: item.title }),
    context: { refs: [item.ref], productId: item.productId },
    plan: { intents: ['Intent.LivePhotoFromVideo'], summary: t('ai.inbox.toLivePhotoPrompt', { title: item.title }) },
  })
}

function createPublishDrafts(refs: string[]) {
  void ai.open({
    fresh: true,
    send: true,
    prompt: t('ai.inbox.publishPrompt', { count: refs.length }),
    context: { refs },
    plan: { intents: ['Intent.PublishDraft'], summary: t('ai.inbox.publishPrompt', { count: refs.length }) },
  })
}

function formatTime(value?: number) {
  return value ? new Date(value).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
}

watch([decision, line], () => {
  picked.value = new Set()
  redoFor.value = ''
  currentRef.value = ''
  void load()
})
watch(() => current.value?.ref, () => { if (redoFor.value === 'one') redoFor.value = '' })
watch(() => picked.value.size, (size) => { if (!size && redoFor.value === 'many') redoFor.value = '' })
watch(redoFor, (value) => value && void nextTick(() => document.querySelector('.inbox__redo')?.scrollIntoView({ block: 'nearest' })))
// 用键盘切换时，左边跟着滚到正在看的那条
watch(currentRef, () => void nextTick(() => document.querySelector('.inbox__row.is-active')?.scrollIntoView({ block: 'nearest' })))

onMounted(() => {
  void load()
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.clearTimeout(seenTimer)
})

/** Claude 的意见：要你看一眼（琥珀）、有问题（红）、没看出问题（绿） */
const CLAUDE_PILL = { look: 'vg-pill--amber', bad: 'vg-pill--red', ok: 'vg-pill--green' }
const claudeMark = (claude: { ok: boolean; look?: boolean }) => (claude.look ? 'look' : claude.ok ? 'ok' : 'bad')
</script>

<template>
  <main class="vg-scope vg-page inbox" data-testid="review-inbox">
    <KmPageHead :icon="Inbox" :title="t('ai.inbox.title')" :desc="t('ai.inbox.desc')">
      <button type="button" class="vg-btn" :disabled="!lastDecided.length || busy" @click="undo"><Undo2 :size="14" /> {{ t('ai.inbox.undo') }}</button>
      <button :title="t('uiHint.shortcuts')" :aria-label="t('uiHint.shortcuts')" :aria-expanded="shortcutsOpen" type="button" class="vg-btn km-icon-btn" @click="shortcutsOpen = !shortcutsOpen"><Keyboard :size="15" /></button>
      <button :title="t('uiHint.refresh')" :aria-label="t('uiHint.refresh')" type="button" class="vg-btn km-icon-btn" :disabled="loading" @click="load()"><RefreshCcw :size="15" :class="{ 'vg-spin': loading }" /></button>
    </KmPageHead>

    <!-- 成员没有「对外发布」时提交上来的，没有就不显示 -->
    <TeamRequests mode="decide" />

    <KmTabs :model-value="decision" :items="tabItems" :aria-label="t('ai.inbox.title')" @update:model-value="decision = $event as Decision">
      <button v-if="decision === 'approved' && items.length" type="button" class="vg-btn vg-btn--sm vg-btn--primary" @click="createPublishDrafts(items.filter((item) => item.line !== 'livephoto').map((item) => item.ref))">
        <SendHorizontal :size="14" /> {{ t('ai.inbox.publishAll') }}
      </button>
      <select v-model="line" class="vg-select vg-select--sm inbox__line" :aria-label="t('ai.inbox.allLines')">
        <option value="">{{ t('ai.inbox.allLines') }}</option>
        <option value="clone">{{ t('ai.line.clone') }}</option>
        <option value="creative">{{ t('ai.line.creative') }}</option>
        <option v-if="items.some((item) => item.line === 'muse')" value="muse">{{ t('ai.line.muse') }}</option>
        <option value="livephoto">{{ t('ai.line.livephoto') }}</option>
      </select>
    </KmTabs>

    <div v-if="shortcutsOpen" class="vg-notice vg-notice--accent inbox__shortcuts">
      <span><kbd>A</kbd> {{ t('ai.inbox.approve') }}</span>
      <span><kbd>R</kbd> {{ t('ai.inbox.redo') }}</span>
      <span v-if="canDaily"><kbd>N</kbd> {{ t('ai.inbox.daily') }}</span>
      <span><kbd>D</kbd> {{ t('ai.inbox.discard') }}</span>
      <span><kbd>←</kbd><kbd>→</kbd> {{ t('ai.inbox.switch') }}</span>
      <span><kbd>X</kbd> {{ t('ai.inbox.pick') }}</span>
      <span><kbd>Z</kbd> {{ t('ai.inbox.undo') }}</span>
    </div>

    <section v-if="!ready && !items.length" class="inbox__loading">
      <div class="vg-card inbox__loading-stage"><span class="vg-skeleton" /></div>
      <div class="vg-card"><UiSkeleton variant="list" :count="6" media /></div>
    </section>
    <div v-else-if="!items.length && !loading" class="vg-card inbox__empty">
      <div class="vg-empty">
        <span class="vg-empty__icon"><Sparkles :size="24" /></span>
        <h3>{{ decision === 'pending' ? t('ai.inbox.emptyPending') : t('ai.inbox.empty') }}</h3>
        <p>{{ t('ai.inbox.emptyHint') }}</p>
        <button type="button" class="vg-btn vg-btn--primary vg-btn--sm" @click="ai.open({ recipeId: 'product-content-pack' })">{{ t('ai.inbox.startRecipe') }}</button>
      </div>
    </div>

    <section v-else class="inbox__stage vg-card">
        <div class="inbox__list">
          <div v-if="decision === 'pending'" class="inbox__bulk">
            <label class="inbox__all"><input type="checkbox" data-testid="inbox-pick-all" :disabled="busy || !good.length" :checked="allPicked(good)" :indeterminate="somePicked(items) && !allPicked(good)" @change="toggleAll(items)" /> {{ picked.size ? t('ai.inbox.picked', { count: picked.size }) : t('ai.inbox.pickGood', { count: good.length }) }}</label>
            <div v-if="picked.size" class="inbox__bulk-actions">
              <button type="button" class="vg-btn vg-btn--sm" :class="{ 'vg-btn--primary': !redoFor }" data-testid="inbox-bulk-approve" :disabled="busy" v-need="['approve', 'publishOut']" @click="decideMany('approved')"><Check :size="14" /> {{ progress ? `${progress.done} / ${progress.total}` : t('ai.inbox.approve') }}</button>
              <button type="button" class="vg-btn vg-btn--sm" data-testid="inbox-bulk-redo" :disabled="busy" @click="redoFor = redoFor === 'many' ? '' : 'many'">{{ t('ai.inbox.redo') }}</button>
              <button v-if="canDaily" type="button" class="vg-btn vg-btn--sm" data-testid="inbox-bulk-daily" :disabled="busy" :title="t('ai.inbox.dailyHint')" v-need="['approve', 'publishOut']" @click="decideMany('daily')">{{ t('ai.inbox.daily') }}</button>
              <button type="button" class="vg-btn vg-btn--sm" data-testid="inbox-bulk-discard" :disabled="busy" @click="decideMany('discarded')">{{ t('ai.inbox.discard') }}</button>
            </div>
          </div>
          <div class="inbox__rows">
            <section v-for="group in groups" :key="group.key" class="inbox__group">
              <label class="inbox__group-head">
                <input v-if="decision === 'pending'" type="checkbox" :disabled="busy || !groupGood(group.items).length" :checked="allPicked(groupGood(group.items))" :indeterminate="somePicked(group.items) && !allPicked(groupGood(group.items))" @change="toggleAll(group.items)" />
                <b>{{ group.name }}</b> <span class="vg-count">{{ group.items.length }}</span>
              </label>
              <div v-for="item in group.items" :key="item.ref" class="inbox__row" :class="{ 'is-active': item.ref === current?.ref }">
                <input v-if="decision === 'pending'" type="checkbox" :aria-label="t('ai.inbox.pick')" :disabled="busy" :checked="picked.has(item.ref)" @change="togglePick([item])" />
                <button type="button" class="inbox__open" :title="item.title" @click="currentRef = item.ref">
                  <img v-if="coverOf(item)" :src="thumbnailUrl(coverOf(item), 160)" alt="" loading="lazy" @error="markBroken(coverOf(item))" />
                  <span v-else class="inbox__thumb-empty"><Film :size="16" /></span>
                  <span class="inbox__row-main">
                    <span>{{ t(`ai.line.${item.line}`) }}</span>
                    <small class="vg-num">{{ formatTime(item.updatedAt) }}</small>
                  </span>
                  <span v-if="item.error" class="vg-pill vg-pill--red">{{ t('ai.inbox.failedCheck') }}</span>
                  <span v-else-if="item.review.claude?.ok === false" class="vg-pill" :class="CLAUDE_PILL[claudeMark(item.review.claude)]">{{ t(`aiManager.claude.${claudeMark(item.review.claude)}`) }}</span>
                </button>
              </div>
            </section>
          </div>
        </div>
        <div class="inbox__media">
          <video v-if="current && playable && isVideo" :key="current.ref" :src="localMediaUrl(current.mediaPath)" :poster="current.previewPath ? thumbnailUrl(current.previewPath, 720) : undefined" controls autoplay muted loop playsinline @error="markBroken(current.mediaPath)"></video>
          <img v-else-if="current && playable" :src="localMediaUrl(current.mediaPath)" alt="" @error="markBroken(current.mediaPath)" />
          <div v-else-if="current" class="inbox__nomedia"><Film :size="24" /><p>{{ ut('k_media_gone') }}</p></div>
          <button type="button" class="inbox__nav inbox__nav--prev" :aria-label="t('ai.inbox.prev')" @click="move(-1)"><ChevronLeft :size="20" /></button>
          <button type="button" class="inbox__nav inbox__nav--next" :aria-label="t('ai.inbox.next')" @click="move(1)"><ChevronRight :size="20" /></button>
        </div>
        <aside v-if="current" class="inbox__meta">
          <div class="inbox__meta-head">
            <span class="km-tag info">{{ t(`ai.line.${current.line}`) }}</span>
            <span class="vg-muted vg-num">{{ index + 1 }} / {{ items.length }}</span>
          </div>
          <div class="inbox__info">
            <h2 class="inbox__title">{{ current.title }}</h2>
            <div v-if="current.error" class="vg-notice vg-notice--danger" data-testid="inbox-problem"><TriangleAlert :size="16" /><span><b>{{ t('ai.inbox.failedCheck') }}</b> {{ current.error }}</span></div>
            <dl class="vg-kv">
              <dt>{{ t('ai.inbox.product') }}</dt>
              <dd>
                <button v-if="current.productId" type="button" class="vg-link" @click="router.push(`/products/${current.productId}`)">{{ current.productName || current.productId }}</button>
                <span v-else>-</span>
              </dd>
              <dt>{{ t('ai.inbox.finishedAt') }}</dt>
              <dd>{{ formatTime(current.updatedAt) }}</dd>
              <template v-if="current.review.decidedAt">
                <dt>{{ t('ai.inbox.decision') }}</dt>
                <dd>{{ t(`ai.inbox.tabs.${current.review.decision}`) }}<template v-if="current.review.reason"> · {{ t(`ai.redo.${current.review.reason}`) }}</template></dd>
              </template>
              <template v-if="current.review.claude">
                <dt>{{ t('aiManager.claude.name') }}</dt>
                <dd data-testid="review-claude"><span class="vg-pill" :class="CLAUDE_PILL[claudeMark(current.review.claude)]">{{ t(`aiManager.claude.${claudeMark(current.review.claude)}`) }}</span> {{ current.review.claude.why }}</dd>
              </template>
              <template v-if="current.review.note">
                <dt>{{ t('ai.inbox.note') }}</dt>
                <dd>{{ current.review.note }}</dd>
              </template>
            </dl>
            <div v-if="redoFor" class="inbox__redo" data-testid="inbox-redo">
              <span class="vg-field__label">{{ t('ai.inbox.redoReason') }}<template v-if="redoFor === 'many'"> · {{ t('ai.inbox.picked', { count: picked.size }) }}</template></span>
              <div class="inbox__reasons">
                <button v-for="reason in REDO_REASONS" :key="reason" type="button" class="vg-chip inbox__reason" :class="{ 'is-on': redoReason === reason }" @click="redoReason = reason">{{ t(`ai.redo.${reason}`) }}</button>
              </div>
              <textarea v-model="redoNote" class="vg-textarea" rows="2" :placeholder="t('ai.inbox.notePlaceholder')"></textarea>
              <p class="vg-field__hint">{{ t('ai.inbox.redoHint') }}</p>
              <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="busy" @click="confirmRedo">{{ t('ai.inbox.confirmRedo') }}</button>
            </div>
          </div>

          <div v-if="decision === 'pending'" class="inbox__decide">
            <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !picked.size && !redoFor }" data-testid="inbox-approve" :disabled="busy" v-need="['approve', 'publishOut']" @click="decide('approved')"><Check :size="15" /> {{ t('ai.inbox.approve') }} <kbd>A</kbd></button>
            <button type="button" class="vg-btn" :disabled="busy" @click="redoFor = redoFor === 'one' ? '' : 'one'"><RotateCcw :size="15" /> {{ t('ai.inbox.redo') }} <kbd>R</kbd></button>
            <button v-if="canDaily" type="button" class="vg-btn" data-testid="inbox-daily" :disabled="busy" :title="t('ai.inbox.dailyHint')" v-need="['approve', 'publishOut']" @click="decide('daily')"><CalendarDays :size="15" /> {{ t('ai.inbox.daily') }} <kbd>N</kbd></button>
            <button type="button" class="vg-btn" :disabled="busy" @click="decide('discarded')"><Trash2 :size="15" /> {{ t('ai.inbox.discard') }} <kbd>D</kbd></button>
          </div>

          <div v-else-if="(decision === 'discarded' || decision === 'redo') && playable" class="inbox__decide">
            <button type="button" class="vg-btn vg-btn--primary" data-testid="inbox-restore" :disabled="busy" :title="t('ai.inbox.restoreHint')" @click="restore(current)"><Undo2 :size="15" /> {{ t('ai.inbox.restore') }}</button>
          </div>

          <div class="inbox__more">
            <button type="button" class="vg-btn vg-btn--sm" @click="router.push(current.route)"><ExternalLink :size="14" /> {{ t('ai.inbox.openProject') }}</button>
            <button v-if="isVideo && current.line !== 'livephoto'" type="button" class="vg-btn vg-btn--sm" @click="convertToLivePhoto(current)"><Sparkles :size="14" /> {{ t('ai.inbox.toLivePhoto') }}</button>
            <button v-if="decision === 'approved' && current.line !== 'livephoto'" type="button" class="vg-btn vg-btn--sm vg-btn--soft" @click="createPublishDrafts([current.ref])"><SendHorizontal :size="14" /> {{ t('ai.inbox.publishOne') }}</button>
          </div>
        </aside>
    </section>

    <Transition name="vg-toast">
      <div v-if="toast" class="vg-toast vg-toast--success inbox__toast">{{ toast }}</div>
    </Transition>
  </main>
</template>

<style scoped>
.inbox { width: min(1400px, 100%); margin: 0 auto; }
.inbox__line { width: 150px; }
.inbox__shortcuts { display: flex; gap: 16px; flex-wrap: wrap; font-size: 13px; }
.inbox__empty { padding: 40px 0; }
.inbox__loading { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 12px; }
.inbox__loading-stage { display: flex; min-height: 420px; padding: 14px; }
.inbox__loading-stage .vg-skeleton { flex: 1; border-radius: var(--km-radius-md); }
.inbox__stage { display: grid; grid-template-columns: minmax(300px, 350px) minmax(0, 1fr) minmax(300px, 350px); height: calc(100vh - 224px); min-height: 520px; padding: 0; overflow: hidden; }
.inbox__list { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid var(--km-line); }
.inbox__bulk { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--km-line); }
.inbox__all { display: flex; align-items: center; gap: 10px; min-height: 22px; font-size: 13px; font-weight: 600; cursor: pointer; }
.inbox__bulk-actions { display: flex; gap: 6px; }
.inbox__bulk-actions .vg-btn { flex: 1 1 auto; min-width: 0; padding: 0 8px; justify-content: center; white-space: nowrap; }
.inbox__rows { flex: 1; min-height: 0; overflow-y: auto; }
.inbox__group-head { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 10px; height: 38px; padding: 0 16px; background: var(--km-raised); font-size: 13px; cursor: pointer; }
.inbox__group-head b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inbox__row { display: flex; align-items: center; gap: 10px; height: 62px; padding: 0 16px; content-visibility: auto; contain-intrinsic-height: 62px; }
.inbox__row:hover { background: var(--km-hover); }
.inbox__row.is-active { background: var(--km-selected); }
.inbox__open { flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; gap: 10px; padding: 0; border: 0; background: none; color: var(--km-text); font-size: 13px; text-align: left; cursor: pointer; }
.inbox__open:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
.inbox__open img, .inbox__thumb-empty { flex: 0 0 auto; width: 36px; height: 48px; border-radius: var(--km-radius-sm); object-fit: cover; background: var(--km-raised); }
.inbox__thumb-empty { display: inline-flex; align-items: center; justify-content: center; color: var(--km-muted); }
.inbox__row-main { display: flex; flex: 1; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; }
.inbox__row-main small { color: var(--km-muted); font-size: 12px; }
.inbox__open .vg-pill { flex: none; }
.inbox__media { position: relative; min-width: 0; min-height: 0; background: var(--km-canvas); display: flex; align-items: center; justify-content: center; }
.inbox__media video, .inbox__media img { max-width: 100%; max-height: 100%; object-fit: contain; }
.inbox__nomedia { display: flex; flex-direction: column; align-items: center; gap: 8px; max-width: 280px; padding: 0 16px; color: var(--km-muted); font-size: 13px; text-align: center; }
.inbox__nomedia p { margin: 0; }
.inbox__nav { position: absolute; top: 50%; transform: translateY(-50%); width: 36px; height: 36px; border: 1px solid var(--km-border); border-radius: 50%; background: var(--km-raised); color: var(--km-text); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.inbox__nav:hover { border-color: var(--km-control); }
.inbox__nav--prev { left: 12px; }
.inbox__nav--next { right: 12px; }
.inbox__meta { min-height: 0; display: flex; flex-direction: column; gap: 12px; padding: 16px; border-left: 1px solid var(--km-line); }
.inbox__info { display: flex; flex: 1; flex-direction: column; gap: 12px; min-height: 0; overflow-y: auto; }
.inbox__meta-head { display: flex; justify-content: space-between; align-items: center; }
.inbox__title { margin: 0; font-size: 16px; line-height: 1.4; }
.inbox__decide { display: flex; flex-direction: column; gap: 8px; }
.inbox__decide .vg-btn { justify-content: flex-start; }
.inbox__decide kbd { margin-left: auto; }
.inbox__redo { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: var(--km-radius-md); background: var(--km-raised); }
.inbox__reasons { display: flex; flex-wrap: wrap; gap: 6px; }
.inbox__reason { cursor: pointer; height: 26px; padding: 0 10px; font-size: 12px; }
.inbox__reason.is-on { background: var(--km-selected); border-color: var(--km-control); color: var(--km-brand-text); }
.inbox__more { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 12px; border-top: 1px solid var(--km-line); }
.inbox__more .vg-btn { flex: 1 1 auto; }
.inbox__toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); z-index: 50; }
kbd { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 4px; border: 1px solid currentColor; border-radius: 4px; font-size: 12px; font-family: inherit; opacity: .7; }
@media (max-width: 1100px) {
  .inbox__stage { grid-template-columns: 280px minmax(0, 1fr); grid-template-rows: 420px auto; height: auto; }
  .inbox__list { grid-row: 1 / 3; max-height: calc(100vh - 220px); }
  .inbox__meta { border-left: 0; border-top: 1px solid var(--km-line); }
}
@media (max-width: 720px) {
  .inbox__stage { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; }
  .inbox__list { grid-row: auto; max-height: 280px; border-right: 0; border-bottom: 1px solid var(--km-line); }
  .inbox__media { height: 420px; }
}
</style>
