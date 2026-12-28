<script setup lang="ts">
/** 看成片：左边放片子，右边自动检查和每个镜头，底部通过 */
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { AlertTriangle, Captions, Clapperboard, Check, CheckCircle2, Eye, FolderOpen, ImageOff, Inbox, LoaderCircle, RefreshCw, Send, Square, VideoOff } from 'lucide-vue-next'
import { askConfirm, notify } from '@/lib/askUser'
import { localMediaUrl, thumbnailUrl } from '@/lib/localMedia'
import { canOpen } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { STORY_VIDEO_YUAN_PER_SEC, storyBusy, storyCanGoOn, storyTake, storyTakeSeconds, type StoryCheck, type StoryJob, type StoryLineEdit, type StoryShot } from '../../../../../shared/storyVideo'
import StoryLinesDialog from './StoryLinesDialog.vue'
import { productTag, progressText, roughYuan, seconds, speakerOf, sv } from './storyText'

const props = defineProps<{ job: StoryJob; acting: Set<string>; act: (key: string, action: () => Promise<StoryJob | void>) => Promise<boolean> }>()
const emit = defineEmits<{ zoom: [path: string, type: 'image' | 'video'] }>()
const router = useRouter()
const api = window.api.storyVideo
const approved = computed(() => props.job.status === 'done')
const working = computed(() => storyBusy(props.job))
const busy = computed(() => working.value || ['reshoot', 'lines', 'approve'].some((key) => props.acting.has(key)))
const linesOpen = ref(false)

/** 重拍、改字幕后文件名可能没变：忙完一次换一次地址，平时刷新不打断播放 */
const version = ref(0)
const videoFailed = ref(false)
watch(() => [props.job.finalPath, busy.value] as const, ([path, now], [oldPath, before]) => { if (path !== oldPath || (before && !now)) { version.value += 1; videoFailed.value = false } })
const videoSrc = computed(() => { const src = localMediaUrl(props.job.finalPath); return src.startsWith('vg:') ? `${src}&v=${version.value}` : src })

const ICON = { ok: CheckCircle2, look: Eye, bad: AlertTriangle }
const checkTitle = (check: StoryCheck) => sv(`check.${check.key}_${check.state}`)
const checkNote = (check: StoryCheck) => check.note || sv(`check.${check.key}Note`)
const broken = reactive(new Set<string>())
const picture = (shot: StoryShot) => { const image = props.job.images[shot.id]; const path = image?.lastPath || image?.path; return path && !broken.has(path) ? path : '' }
const says = (shot: StoryShot) => (shot.line ? `${speakerOf(props.job, shot.line)}${sv('final.colon')}${shot.line.zh || shot.line.text}` : sv('line.none'))
const isWorking = (shot: StoryShot) => Boolean(props.job.working?.includes(shot.id))
/** 没拍出来、或没查成的，说清楚 */
function doubt(shot: StoryShot) {
  const take = storyTake(props.job.takes[shot.id])
  if (take?.status === 'ok') return null
  return { text: sv(take ? 'take.look' : 'take.missing'), note: (take ?? props.job.takes[shot.id]?.at(-1))?.problem || '' }
}
function open(shot: StoryShot) {
  const path = storyTake(props.job.takes[shot.id])?.path
  if (path) emit('zoom', path, 'video')
  else if (picture(shot)) emit('zoom', picture(shot), 'image')
}

async function reshoot(shot: StoryShot, index: number) {
  const text = sv('final.reshootText', { yuan: roughYuan(storyTakeSeconds(shot) * STORY_VIDEO_YUAN_PER_SEC) }) + (approved.value ? `\n${sv('final.redoDone')}` : '')
  if (await askConfirm(text, { title: sv('final.reshootTitle', { n: index + 1 }), ok: sv('final.reshoot') }) && !busy.value) await props.act('reshoot', () => api.reshoot(props.job.id, shot.id))
}
async function saveLines(edits: StoryLineEdit[]) {
  if (await props.act('lines', () => api.saveLines(props.job.id, edits))) linesOpen.value = false
}
async function approve() {
  if (await props.act('approve', () => api.approve(props.job.id))) notify(sv('final.approved'), 'success')
}
const showFolder = () => void Promise.resolve(window.api.shell.showItemInFolder(props.job.finalPath!)).catch((error) => notify(String((error as Error)?.message || error), 'error'))
/** 没有人物、没有人说话的片子，不列这两项 */
const shownChecks = computed(() => (props.job.checks ?? []).filter((check) => check.state !== 'ok' || !(check.key === 'people' && !props.job.cast.length) && !(check.key === 'lines' && props.job.voice === 'caption')))
</script>

<template>
  <div class="sf" data-testid="story-final">
    <div class="sf__player">
      <video v-if="job.finalPath && !videoFailed" :key="videoSrc" :src="videoSrc" :poster="job.coverPath ? localMediaUrl(job.coverPath) : undefined" :controls="!working" playsinline preload="metadata" :aria-label="job.title" data-testid="story-video" @error="videoFailed = true" />
      <span v-else class="sf__none"><VideoOff :size="24" />{{ sv('final.noVideo') }}</span>
      <span v-if="working || acting.has('lines')" class="sf__cover"><LoaderCircle :size="24" class="vg-spin" />{{ acting.has('lines') ? sv('final.cutting') : progressText(job) }}</span>
    </div>
    <div class="sf__side">
      <section v-if="job.checks?.length" class="vg-card sf__sec" data-testid="story-checks">
        <h2>{{ sv('final.checks') }}</h2>
        <div class="sf__checks">
          <div v-for="check in shownChecks" :key="check.key" :class="`is-${check.state}`" :data-check="check.key"><component :is="ICON[check.state]" :size="16" /><span><b>{{ checkTitle(check) }}</b><small>{{ checkNote(check) }}</small></span></div>
        </div>
      </section>
      <section class="vg-card sf__sec">
        <h2>{{ sv('final.shots') }}<span class="vg-count">{{ job.shots.length }}</span><small>{{ sv('final.shotsTip') }}</small></h2>
        <div v-for="(shot, i) in job.shots" :key="shot.id" class="sf__row" :data-shot-id="shot.id">
          <button type="button" class="sf__thumb" :title="sv('board.playTake')" :aria-label="`${sv('board.playTake')} ${i + 1}`" @click="open(shot)"><img v-if="picture(shot)" :src="thumbnailUrl(picture(shot), 60)" alt="" @error="broken.add(picture(shot))" /><ImageOff v-else :size="16" /></button>
          <span class="sf__text"><b>{{ shot.scene }}</b><small>{{ says(shot) }}</small><small v-if="doubt(shot)?.note && !isWorking(shot)" class="is-warn">{{ doubt(shot)!.note }}</small></span>
          <span v-if="doubt(shot) && !isWorking(shot)" class="km-tag warning">{{ doubt(shot)!.text }}</span>
          <span v-else-if="productTag(shot)" class="km-tag info sf__use">{{ productTag(shot) }}</span>
          <span class="sf__sec1">{{ seconds(shot.seconds) }}</span>
          <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--sm" data-testid="story-reshoot" :aria-label="`${sv('final.reshoot')} ${i + 1}`" :disabled="busy" @click="reshoot(shot, i)"><LoaderCircle v-if="isWorking(shot)" :size="14" class="vg-spin" /><RefreshCw v-else :size="14" />{{ sv(isWorking(shot) ? 'final.reshooting' : 'final.reshoot') }}</button>
        </div>
      </section>
    </div>
  </div>

  <footer class="km-actionbar">
    <span v-if="approved" class="km-ok" data-testid="story-approved"><CheckCircle2 />{{ sv('final.approved') }}</span>
    <span v-else>{{ sv(job.voice === 'caption' ? 'final.tip' : 'final.tipSpeech') }}</span>
    <div class="km-actionbar__right">
      <button v-if="working" type="button" class="vg-btn" data-testid="story-stop" :disabled="acting.has('stop')" @click="act('stop', () => api.stop(job.id))"><Square :size="14" />{{ sv('list.stop') }}</button>
      <button v-if="!working && job.shots.some((shot) => shot.line)" type="button" class="vg-btn" data-testid="story-lines" :disabled="busy" @click="linesOpen = true"><Captions :size="16" />{{ sv('final.lines') }}</button>
      <button v-if="job.finalPath" type="button" class="vg-btn" data-testid="story-folder" @click="showFolder"><FolderOpen :size="16" />{{ sv('final.folder') }}</button>
      <button v-if="!working && storyCanGoOn(job)" v-need="['create','spendPoints']" type="button" class="vg-btn" data-testid="story-sequel" :disabled="busy" @click="router.push({ path: '/story', query: { next: job.id } })"><Clapperboard :size="16" />{{ sv('series.go') }}</button>
      <template v-if="approved">
        <button v-if="canOpen('/inbox')" type="button" class="vg-btn" data-testid="story-inbox" @click="router.push('/inbox')"><Inbox :size="16" />{{ sv('final.inbox') }}</button>
        <button v-if="canOpen('/publish')" type="button" class="vg-btn vg-btn--primary" data-testid="story-publish" @click="router.push('/publish')"><Send :size="16" />{{ sv('final.publish') }}</button>
      </template>
      <button v-else v-need="'storyVideo.approve'" type="button" class="vg-btn vg-btn--primary" data-testid="story-approve" :disabled="busy || !job.finalPath" @click="approve"><LoaderCircle v-if="acting.has('approve')" :size="16" class="vg-spin" /><Check v-else :size="16" />{{ sv('final.approve') }}</button>
    </div>
  </footer>
  <StoryLinesDialog v-if="linesOpen" :job="job" :busy="acting.has('lines')" @close="linesOpen = false" @save="saveLines" />
</template>

<style scoped>
.sf { display: grid; grid-template-columns: 347px minmax(0, 1fr); gap: 18px; align-items: start; }
.sf__player { position: sticky; top: 0; aspect-ratio: 9 / 16; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); }
.sf__player video { display: block; width: 100%; height: 100%; object-fit: cover; }
.sf__none, .sf__cover { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 0 20px; font-size: 13px; text-align: center; color: var(--km-muted); }
.sf__cover { background: color-mix(in srgb, var(--km-panel) 82%, transparent); color: var(--km-text); }
.sf__cover svg { color: var(--km-info); }
.sf__side { display: flex; flex-direction: column; gap: 14px; min-width: 0; container-type: inline-size; }
.sf__sec { padding: 10px 16px 14px; }
.sf__sec h2 { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; font-size: 15px; font-weight: 600; line-height: 24px; color: var(--km-text); }
.sf__sec h2 small { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--km-muted); }
.sf__checks { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.sf__checks > div { display: flex; align-items: flex-start; gap: 10px; min-width: 0; padding: 12px 14px; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); background: var(--km-raised); overflow-wrap: anywhere; }
.sf__checks svg { flex: none; margin-top: 2px; color: var(--km-success); }
.sf__checks .is-look svg { color: var(--km-warning); }
.sf__checks .is-bad svg { color: var(--km-danger); }
.sf__checks span { min-width: 0; }
.sf__checks b { display: block; font-size: 13px; font-weight: 600; line-height: 20px; color: var(--km-text); }
.sf__checks small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
.sf__row { display: flex; align-items: center; gap: 12px; padding: 13px 0; border-top: 1px solid var(--km-line); }
h2 + .sf__row { border-top: 0; }
.sf__row:last-child { padding-bottom: 0; }
.sf__thumb { display: grid; place-items: center; flex: none; width: 42px; height: 60px; padding: 0; overflow: hidden; border: 0; border-radius: var(--km-radius-sm); background: var(--km-raised); color: var(--km-muted); cursor: pointer; }
.sf__thumb img { width: 100%; height: 100%; object-fit: cover; }
.sf__text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.sf__text b { display: block; font-size: 14px; font-weight: 500; line-height: 20px; color: var(--km-text); }
.sf__text small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
.sf__text small.is-warn { color: var(--km-warning); }
.sf__sec1 { min-width: 56px; font-size: 13px; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--km-muted); }
@media (max-width: 1279px) { .sf { grid-template-columns: 288px minmax(0, 1fr); } }
</style>
