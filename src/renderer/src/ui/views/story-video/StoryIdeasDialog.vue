<script setup lang="ts">
/** 挑一个点子：三张卡片，方向键能换 */
import { ref, watch } from 'vue'
import { CheckCircle2, Lightbulb, LoaderCircle, RefreshCw } from 'lucide-vue-next'
import { vNeed } from '@/lib/teamNeed'
import { storyIdeaEstimate, type StoryIdea, type StoryJob } from '../../../../../shared/storyVideo'
import StoryDialog from './StoryDialog.vue'
import { jobLine, roughYuan, sv } from './storyText'

const props = defineProps<{ job: StoryJob; busy: '' | 'more' | 'choose' }>()
const emit = defineEmits<{ close: []; more: []; choose: [ideaId: string] }>()
const picked = ref('')
watch(() => props.job.ideas.map((idea) => idea.id).join(), () => {
  if (!props.job.ideas.some((idea) => idea.id === picked.value)) picked.value = (props.job.ideas.find((idea) => idea.id === props.job.ideaId) ?? props.job.ideas[0])?.id ?? ''
}, { immediate: true })
const PARTS = ['hook', 'twist', 'product'] as const
const size = (idea: StoryIdea) => [sv('ideas.shots', { n: idea.shots }), sv('ideas.about', { n: Math.round(idea.seconds) }), sv(idea.people ? 'ideas.people' : 'ideas.noPeople', { n: idea.people })].join(' · ')
function price(idea: StoryIdea) {
  const { images, videos, yuan } = storyIdeaEstimate(idea, Boolean(props.job.series))
  return sv('ideas.cost', { images, videos, yuan: roughYuan(yuan) })
}
</script>

<template>
  <StoryDialog wide :title="sv('ideas.title')" :desc="jobLine(job)" :icon="Lightbulb" :busy="Boolean(busy)" testid="story-ideas-dialog" @close="emit('close')">
    <div class="si" role="radiogroup" :aria-label="sv('ideas.title')">
      <label v-for="idea in job.ideas" :key="idea.id" class="si__card" :class="{ 'is-on': picked === idea.id }" data-testid="story-idea">
        <input v-model="picked" type="radio" name="story-idea" :value="idea.id" :disabled="Boolean(busy)" />
        <h3>{{ idea.title }}<CheckCircle2 v-if="picked === idea.id" :size="18" /></h3>
        <span v-if="idea.genre" class="km-tag neutral si__genre">{{ sv(`genre.${idea.genre}`) }}</span>
        <dl>
          <div v-for="part in PARTS" :key="part"><dt>{{ sv(`ideas.${part}`) }}</dt><dd>{{ idea[part] }}</dd></div>
        </dl>
        <p>{{ size(idea) }}<br />{{ price(idea) }}</p>
      </label>
    </div>
    <template #foot>
      <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--ghost si__more" data-testid="story-more-ideas" :disabled="Boolean(busy)" @click="emit('more')"><LoaderCircle v-if="busy === 'more'" :size="15" class="vg-spin" /><RefreshCw v-else :size="15" />{{ sv('ideas.more') }}</button>
    </template>
    <template #actions>
      <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--primary" data-testid="story-choose" :disabled="Boolean(busy) || !picked" @click="emit('choose', picked)"><LoaderCircle v-if="busy === 'choose'" class="vg-spin" />{{ sv('ideas.choose') }}</button>
    </template>
  </StoryDialog>
</template>

<style scoped>
.si { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
.si__card { position: relative; display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 16px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); cursor: pointer; transition: background var(--km-fast) var(--km-ease), border-color var(--km-fast) var(--km-ease); }
.si__card:hover { border-color: var(--km-control); }
.si__card.is-on { border-color: var(--km-brand); background: var(--km-selected); }
.si__card:has(input:focus-visible) { outline: 2px solid var(--km-focus); outline-offset: 3px; }
.si__card input { position: absolute; opacity: 0; pointer-events: none; }
.si__card h3 { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; font-size: 16px; font-weight: 600; line-height: 24px; color: var(--km-text); overflow-wrap: anywhere; }
.si__card h3 svg { flex: none; color: var(--km-brand-text); }
.si__genre { align-self: flex-start; }
.si__card dl { display: grid; gap: 8px; margin: 0; }
.si__card dt { font-size: 12px; line-height: 18px; color: var(--km-muted); }
.si__card dd { margin: 0; font-size: 13px; line-height: 20px; color: var(--km-body); overflow-wrap: anywhere; }
.si__card p { margin: auto 0 0; padding-top: 10px; border-top: 1px solid var(--km-line); font-size: 12px; line-height: 18px; color: var(--km-muted); }
.si__more { height: var(--km-control-md); margin-left: -10px; }
</style>
