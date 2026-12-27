<script setup lang="ts">
/** 看分镜：人物和商品 → 镜头卡片 → 底部开拍。正在画、正在拍、停下来的也用这一页 */
import { computed, ref } from 'vue'
import { AlertTriangle, CheckCircle2, Clapperboard, LoaderCircle, Package, Square, UserRound, Users } from 'lucide-vue-next'
import { askConfirm, askText } from '@/lib/askUser'
import { thumbnailUrl } from '@/lib/localMedia'
import { vNeed } from '@/lib/teamNeed'
import { STORY_IMAGE_YUAN, storyShootEstimate, type StoryJob, type StoryShot } from '../../../../../shared/storyVideo'
import StoryCastDialog from './StoryCastDialog.vue'
import StoryShotCard from './StoryShotCard.vue'
import { drawnCount, progressText, roughYuan, sv } from './storyText'
import type { LineDrafts } from './useLineDrafts'

const props = defineProps<{ job: StoryJob; photo?: string; drafts: LineDrafts; acting: Set<string>; act: (key: string, action: () => Promise<StoryJob | void>) => Promise<boolean> }>()
const emit = defineEmits<{ back: []; zoom: [path: string, type: 'image' | 'video'] }>()
const api = window.api.storyVideo
const working = computed(() => Boolean(props.job.working?.length))
const halted = computed(() => props.job.status === 'failed' || props.job.status === 'stopped')
/** 拍到一半没成的也能改：换张图、改句台词再接着拍 */
const mode = computed(() => (props.job.status === 'drawing' ? 'draw' : props.job.status === 'shooting' ? 'film' : props.job.status === 'board' || props.job.resume === 'shooting' ? 'edit' : 'view'))
/** 会改图、会开拍的按钮，同一时间只让做一件 */
const busy = computed(() => working.value || ['redraw', 'cast', 'shoot', 'back'].some((key) => props.acting.has(key)))
const castOpen = ref(false)

/** 分镜还没写好时先摆几张空卡，点子里说几个镜头就几张 */
const idea = computed(() => props.job.ideas.find((item) => item.id === props.job.ideaId))
const blanks = computed(() => (props.job.shots.length || mode.value !== 'draw' ? 0 : idea.value?.shots ?? 4))
const people = computed(() => (props.job.cast.length || mode.value !== 'draw' ? 0 : idea.value?.people ?? 0))
const few = computed(() => (props.job.shots.length || blanks.value) <= 3)

const images = computed(() => props.job.shots.map((shot) => props.job.images[shot.id]))
const missing = computed(() => props.job.shots.length - drawnCount(props.job))
const bad = computed(() => images.value.filter((image) => image?.status === 'bad').length)
const unsure = computed(() => images.value.filter((image) => image?.status === 'unsure').length)
const estimate = computed(() => storyShootEstimate(props.job))
const summary = computed(() => {
  if (working.value) return { tone: 'wait', text: sv('board.waitRedraw') }
  if (missing.value) return { tone: 'lack', text: sv('board.missing', { n: missing.value }) }
  if (props.drafts.dirty.value.length) return { tone: 'lack', text: sv('board.unsaved') }
  if (bad.value) return { tone: 'lack', text: sv('board.badCount', { n: bad.value }) }
  if (unsure.value) return { tone: 'lack', text: sv('board.unsureCount', { n: unsure.value }) }
  return { tone: 'ok', text: sv(props.job.shots.some((shot) => shot.product !== 'none') ? 'board.allSame' : 'board.allDrawn') }
})
const blocked = computed(() => (working.value || missing.value || props.drafts.dirty.value.length ? summary.value.text : ''))
const cost = computed(() => {
  const { videos, seconds, yuan } = estimate.value
  return videos ? sv('board.cost', { videos, seconds: Math.round(seconds), yuan: roughYuan(yuan) }) : sv('board.noCost')
})

async function redraw(shot: StoryShot, index: number) {
  const yuan = STORY_IMAGE_YUAN * (shot.product === 'morph' ? 2 : 1)
  const note = await askText(sv('board.redrawText', { yuan: roughYuan(yuan) }), '', { title: sv('board.redrawTitle', { n: index + 1 }), ok: sv('board.redraw'), allowEmpty: true })
  // 刚改的台词先存好：开始重画以后就不能存了
  if (note !== null && !busy.value && (await props.drafts.saveAll())) await props.act('redraw', () => api.redrawShot(props.job.id, shot.id, note.trim() || undefined))
}
async function redrawCast(castId: string, note: string) {
  if ((await props.drafts.saveAll()) && await props.act('cast', () => api.redrawCast(props.job.id, castId, note || undefined))) castOpen.value = false
}
async function backToIdeas() {
  if (!(await askConfirm(sv('board.backText'), { title: sv('board.back'), ok: sv('board.back'), danger: true }))) return
  await props.drafts.saveAll()
  if (await props.act('back', () => api.backToIdeas(props.job.id))) emit('back')
}
const shoot = () => { if (!blocked.value && !busy.value) void props.act('shoot', () => api.shoot(props.job.id)) }
</script>

<template>
  <section class="vg-card sb__cast" data-testid="story-cast">
    <h2>{{ sv(job.cast.length || people ? 'board.castTitle' : 'board.productTitle') }}</h2>
    <div v-for="person in job.cast" :key="person.id" class="sb__who" :title="person.problem || `${person.name} · ${person.look}`">
      <span class="sb__face"><LoaderCircle v-if="job.working?.includes(person.id) || (!person.path && mode === 'draw')" :size="18" class="vg-spin" /><img v-else-if="person.path" :src="thumbnailUrl(person.path, 80)" alt="" /><UserRound v-else :size="18" /></span>
      <span><b>{{ person.name }}</b><small :class="{ 'is-warn': person.problem }">{{ person.problem || person.look }}</small></span>
    </div>
    <div v-for="i in people" :key="i" class="sb__who"><span class="sb__face"><LoaderCircle :size="18" class="vg-spin" /></span><span><i class="sb__line" /><i class="sb__line is-short" /></span></div>
    <hr v-if="job.cast.length || people" />
    <div class="sb__who is-product" :title="job.productName">
      <span class="sb__face"><img v-if="photo" :src="thumbnailUrl(photo, 80)" alt="" /><Package v-else :size="18" /></span>
      <span><b>{{ job.productName }}</b><small>{{ sv('board.productNote') }}</small></span>
    </div>
    <button v-if="mode === 'edit' && job.cast.length" type="button" class="vg-btn vg-btn--sm sb__change" data-testid="story-cast-change" :disabled="busy" @click="castOpen = true"><Users :size="14" />{{ sv('cast.title') }}</button>
  </section>

  <div class="sb__shots" :class="{ 'is-few': few }" :style="{ '--n': Math.max(4, job.shots.length || blanks) }" data-testid="story-shots">
    <StoryShotCard v-for="(shot, i) in job.shots" :key="shot.id" :job="job" :shot="shot" :index="i" :mode="mode" :drafts="drafts" :busy="busy" @redraw="redraw(shot, i)" @zoom="(path, type) => emit('zoom', path, type)" />
    <article v-for="i in blanks" :key="`blank${i}`" class="sb__blank" aria-hidden="true"><span /><div><i class="sb__line is-short" /><i class="sb__line" /><i class="sb__line" /></div></article>
  </div>

  <footer v-if="!halted || job.ideas.length" class="km-actionbar sb__bar">
    <div v-if="halted" class="km-actionbar__right"><button v-need="'create'" type="button" class="vg-btn" data-testid="story-back-ideas" :disabled="busy" @click="backToIdeas">{{ sv('board.back') }}</button></div>
    <template v-else-if="mode === 'edit'">
      <span v-if="summary.tone === 'ok'" class="km-ok" data-testid="story-summary"><CheckCircle2 />{{ summary.text }}</span>
      <span v-else-if="summary.tone === 'wait'" class="sb__wait" data-testid="story-summary"><LoaderCircle :size="15" class="vg-spin" />{{ summary.text }}</span>
      <span v-else class="km-lack" data-testid="story-summary"><AlertTriangle />{{ summary.text }}</span>
      <span>{{ cost }}</span>
      <div class="km-actionbar__right">
        <button v-if="working" type="button" class="vg-btn" data-testid="story-stop" :disabled="acting.has('stop')" @click="act('stop', () => api.stop(job.id))"><Square :size="14" />{{ sv('list.stop') }}</button>
        <button v-else v-need="'create'" type="button" class="vg-btn" data-testid="story-back-ideas" :disabled="busy" @click="backToIdeas">{{ sv('board.back') }}</button>
        <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--primary" data-testid="story-shoot" :title="blocked || undefined" :disabled="busy || Boolean(blocked)" @click="shoot"><LoaderCircle v-if="acting.has('shoot')" :size="16" class="vg-spin" /><Clapperboard v-else :size="16" />{{ sv('board.shoot') }}</button>
      </div>
    </template>
    <template v-else>
      <span class="sb__wait" data-testid="story-summary"><LoaderCircle v-if="!job.queued" :size="15" class="vg-spin" />{{ progressText(job) }}</span>
      <span class="sb__tip">{{ sv(mode === 'draw' ? 'board.drawTip' : 'board.shootTip') }}</span>
      <div class="km-actionbar__right"><button type="button" class="vg-btn" data-testid="story-stop" :disabled="acting.has('stop')" @click="act('stop', () => api.stop(job.id))"><Square :size="14" />{{ sv('list.stop') }}</button></div>
    </template>
  </footer>
  <StoryCastDialog v-if="castOpen && mode === 'edit'" :job="job" :busy="acting.has('cast')" @close="castOpen = false" @redraw="redrawCast" />
</template>

<style scoped>
.sb__cast { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 20px; padding: 10px 16px; }
.sb__cast h2 { margin: 0; font-size: 15px; font-weight: 600; line-height: 24px; color: var(--km-text); }
.sb__cast hr { width: 1px; height: 32px; margin: 0; border: 0; background: var(--km-line); }
.sb__who { display: flex; align-items: center; gap: 10px; min-width: 0; max-width: 260px; }
.sb__who > span:last-child { min-width: 0; }
.sb__face { display: grid; place-items: center; flex: none; width: 40px; height: 40px; overflow: hidden; border-radius: 50%; background: var(--km-raised); color: var(--km-muted); }
.is-product .sb__face { border-radius: var(--km-radius-md); }
.sb__face img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 25%; }
.sb__who b, .sb__who small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb__who b { font-size: 13px; font-weight: 600; line-height: 20px; color: var(--km-text); }
.sb__who small { font-size: 12px; line-height: 16px; color: var(--km-muted); }
.sb__who small.is-warn { color: var(--km-warning); }
.sb__change { margin-left: auto; }
/* 4～6 个镜头排一行，放不下就换行；3 个以内改成左图右字，不留大片空白 */
.sb__shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(max(200px, calc((100% - 14px * (var(--n) - 1)) / var(--n))), 1fr)); gap: 14px; }
.sb__shots.is-few { grid-template-columns: repeat(auto-fit, minmax(min(100%, 370px), 1fr)); }
.is-few :deep(.sh), .is-few .sb__blank { flex-direction: row; }
.is-few :deep(.sh__pic), .is-few .sb__blank > span { width: 180px; height: auto; min-height: 320px; }
.is-few :deep(.sh__img) { position: absolute; inset: 0; }
.sb__blank { display: flex; flex-direction: column; min-width: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); }
.sb__blank > span { flex: none; height: 296px; background: var(--km-raised); }
.sb__blank > div { display: flex; flex: 1; flex-direction: column; gap: 12px; min-height: 150px; padding: 14px 12px; }
.sb__line { display: block; width: 100%; min-width: 90px; height: 10px; border-radius: var(--km-radius-sm); background: var(--km-hover); animation: sb-pulse 1.4s var(--km-ease) infinite alternate; }
.sb__line.is-short { width: 50%; min-width: 50px; }
.sb__who .sb__line + .sb__line { margin-top: 7px; }
@keyframes sb-pulse { to { opacity: .45; } }
.sb__wait { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; font-variant-numeric: tabular-nums; color: var(--km-info); }
</style>
