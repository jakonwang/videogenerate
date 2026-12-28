<script setup lang="ts">
/** 一条剧情创意：看分镜、拍视频、看成片都在这一页，按走到哪一步换内容 */
import { computed, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { AlertTriangle, CircleHelp, Drama, Info, LoaderCircle, RotateCcw, Square } from 'lucide-vue-next'
import KmPageHead from '../../components/km/KmPageHead.vue'
import VideoPreviewModal from '../../components/VideoPreviewModal.vue'
import { useSpendText } from '../ai-manager/spendText'
import { askConfirm } from '@/lib/askUser'
import { localMediaUrl } from '@/lib/localMedia'
import { vNeed } from '@/lib/teamNeed'
import { storyBusy } from '../../../../../shared/storyVideo'
import StoryBoard from './StoryBoard.vue'
import StoryFinal from './StoryFinal.vue'
import StorySteps from './StorySteps.vue'
import { byJob, jobLine, kindText, progressText, seconds, stageOf, sv } from './storyText'
import { useLineDrafts } from './useLineDrafts'
import { useStoryJobs } from './useStoryJobs'

const route = useRoute()
const router = useRouter()
const { jobs, loaded, loadFailed, photos, costs, acting, load, run } = useStoryJobs()
const { total } = useSpendText()
const api = window.api.storyVideo
const id = computed(() => String(route.params.id || ''))
const job = computed(() => jobs.value.find((item) => item.id === id.value))
const drafts = useLineDrafts(job, (edits) => run(`lines:${edits[0]!.shotId}`, () => api.saveLines(id.value, edits)))
const preview = ref<{ path: string; type: 'image' | 'video' } | null>(null)
const halted = computed(() => job.value?.status === 'failed' || job.value?.status === 'stopped')
/** 重拍一个镜头、改字幕时也留在成片这一页，旧片还在 */
const isFinal = computed(() => job.value?.status === 'review' || job.value?.status === 'done' || Boolean(job.value?.finalPath && job.value.status === 'shooting'))
const costText = computed(() => { const cost = job.value && byJob(costs.value, job.value.id); return cost && (cost.yuan || cost.unpriced) ? sv('final.spent', { money: total({ ...cost, count: cost.yuan ? Infinity : cost.unpriced }) }) : '' })
const desc = computed(() => {
  if (!job.value) return ''
  if (!isFinal.value) return jobLine(job.value)
  return [job.value.series ? sv('series.episode', { n: job.value.series.no }) : '', kindText(job.value), job.value.productName, job.value.finalSec ? seconds(Math.round(job.value.finalSec)) : '', costText.value].filter(Boolean).join(' · ')
})

const toList = () => void router.push('/story')
/** 点子在列表页的弹窗里挑 */
const toIdeas = () => void router.replace({ path: '/story', query: { pick: id.value } })
watch(() => job.value?.status, (status) => { if (status === 'pick') toIdeas() })
const retry = () => void run('retry', () => api.retry(id.value))

/** 刚改的字还没存上就离开：先存，存不上再问 */
onBeforeRouteLeave(async () => {
  if (!drafts.dirty.value.length || !job.value || storyBusy(job.value)) return true
  return (await drafts.saveAll()) || askConfirm(sv('dialog.discard'), { ok: sv('dialog.discardOk'), danger: true })
})
</script>

<template>
  <div class="vg-scope vg-page sj" data-testid="story-project" :data-status="job?.status">
    <KmPageHead back :icon="Drama" :title="job ? job.title || job.productName : sv('project.title')" :desc="desc" @back="toList">
      <StorySteps v-if="job" :at="stageOf(job)" />
    </KmPageHead>

    <div v-if="job && halted" class="km-banner" :class="{ danger: job.status === 'failed' }" role="alert" data-testid="story-halted">
      <AlertTriangle v-if="job.status === 'failed'" :size="16" /><Info v-else :size="16" />
      <span class="sj__why"><b>{{ sv(job.status === 'failed' ? 'project.failed' : 'project.stopped') }}</b><template v-if="job.error"> {{ job.error }}</template><small>{{ sv('list.retryHint') }}</small></span>
      <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--primary" data-testid="story-retry" :disabled="acting.has('retry')" @click="retry"><LoaderCircle v-if="acting.has('retry')" :size="15" class="vg-spin" /><RotateCcw v-else :size="15" />{{ sv('list.retry') }}</button>
    </div>

    <!-- 重画、重拍没成，原来那张、那段还在：说一声就好 -->
    <div v-else-if="job?.error && !storyBusy(job)" class="km-banner warning" role="alert" data-testid="story-error"><AlertTriangle :size="16" /><span class="sj__why">{{ job.error }}</span></div>

    <section v-if="!job" class="vg-card vg-empty sj__empty">
      <span class="vg-empty__icon"><LoaderCircle v-if="!loaded" :size="24" class="vg-spin" /><AlertTriangle v-else-if="loadFailed" :size="24" /><CircleHelp v-else :size="24" /></span>
      <template v-if="loaded">
        <h3>{{ sv(loadFailed ? 'list.loadFailed' : 'project.missing') }}</h3>
        <button type="button" class="vg-btn" @click="loadFailed ? load() : toList()">{{ sv(loadFailed ? 'list.reload' : 'project.toList') }}</button>
      </template>
    </section>
    <section v-else-if="job.status === 'thinking' || job.status === 'pick'" class="vg-card vg-empty sj__empty" data-testid="story-thinking">
      <span class="vg-empty__icon"><LoaderCircle :size="24" class="vg-spin" /></span>
      <h3>{{ progressText({ ...job, status: 'thinking' }) }}</h3>
      <p>{{ sv('project.thinkingTip') }}</p>
      <button v-if="job.status === 'thinking'" type="button" class="vg-btn" :disabled="acting.has('stop')" @click="run('stop', () => api.stop(id))"><Square :size="14" />{{ sv('list.stop') }}</button>
    </section>
    <StoryFinal v-else-if="isFinal" :job="job" :acting="acting" :act="run" @zoom="(path, type) => (preview = { path, type })" />
    <StoryBoard v-else-if="job.shots.length || job.status === 'drawing'" :job="job" :photo="photos.get(job.productId)" :drafts="drafts" :acting="acting" :act="run" @back="toIdeas" @zoom="(path, type) => (preview = { path, type })" />
  </div>
  <Teleport to="body"><VideoPreviewModal :open="Boolean(preview)" :src="preview ? localMediaUrl(preview.path) : null" :media-type="preview?.type" :title="job?.title" @close="preview = null" /></Teleport>
</template>

<style scoped>
.sj__why { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.sj__why b { font-weight: 600; color: var(--km-text); }
.sj__why small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
.sj .km-banner > svg { flex: none; }
.sj .km-banner.danger > svg { color: var(--km-danger); }
.sj .km-banner.warning > svg { color: var(--km-warning); }
.sj__empty { min-height: 320px; }
</style>
