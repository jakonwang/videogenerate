<script setup lang="ts">
/** 换人物：选一个人，可以写想换成什么样；有他的镜头都要重画 */
import { computed, ref } from 'vue'
import { AlertTriangle, LoaderCircle, UserRound, Users } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { vNeed } from '@/lib/teamNeed'
import { STORY_IMAGE_YUAN, type StoryJob } from '../../../../../shared/storyVideo'
import StoryDialog from './StoryDialog.vue'
import { roughYuan, sv } from './storyText'

const props = defineProps<{ job: StoryJob; busy: boolean }>()
const emit = defineEmits<{ close: []; redraw: [castId: string, note: string] }>()
const picked = ref(props.job.cast.find((person) => person.problem)?.id ?? props.job.cast[0]?.id ?? '')
const note = ref('')
const shots = computed(() => props.job.shots.filter((shot) => shot.cast.includes(picked.value)))
const yuan = computed(() => (1 + shots.value.reduce((sum, shot) => sum + (shot.product === 'morph' ? 2 : 1), 0)) * STORY_IMAGE_YUAN)
const submit = () => { if (picked.value && !props.busy) emit('redraw', picked.value, note.value.trim()) }
</script>

<template>
  <StoryDialog :title="sv('cast.title')" :desc="sv('cast.desc')" :icon="Users" :busy="busy" :dirty="Boolean(note.trim())" testid="story-cast-dialog" @close="emit('close')">
    <div class="vg-field">
      <span id="story-cast-who" class="vg-field__label">{{ sv('cast.who') }}</span>
      <div class="sp" role="radiogroup" aria-labelledby="story-cast-who">
        <label v-for="person in job.cast" :key="person.id" class="sp__one" :class="{ 'is-on': picked === person.id }" data-testid="story-cast-option">
          <input v-model="picked" type="radio" name="story-cast" :value="person.id" />
          <span class="sp__pic"><img v-if="person.path" :src="thumbnailUrl(person.path, 64)" alt="" /><UserRound v-else :size="22" /></span>
          <span><b>{{ person.name }}</b><small>{{ person.look }}</small></span>
        </label>
      </div>
    </div>
    <label class="vg-field">
      <span class="vg-field__label">{{ sv('cast.note') }}</span>
      <input v-model="note" class="vg-input" maxlength="200" data-testid="story-cast-note" :placeholder="sv('cast.notePlaceholder')" @keydown.enter="!$event.isComposing && submit()" />
    </label>
    <div class="km-banner warning" data-testid="story-cast-warn"><AlertTriangle :size="15" />{{ sv('cast.warn', { n: shots.length, yuan: roughYuan(yuan) }) }}</div>
    <template #actions>
      <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--primary" data-testid="story-cast-go" :disabled="busy || !picked" @click="submit"><LoaderCircle v-if="busy" class="vg-spin" />{{ sv('cast.go') }}</button>
    </template>
  </StoryDialog>
</template>

<style scoped>
.sp { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.sp__one { position: relative; display: flex; align-items: center; gap: 12px; min-width: 0; padding: 10px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); cursor: pointer; }
.sp__one:hover { border-color: var(--km-control); }
.sp__one.is-on { border-color: var(--km-brand); background: var(--km-selected); }
.sp__one:has(input:focus-visible) { outline: 2px solid var(--km-focus); outline-offset: 3px; }
.sp__one input { position: absolute; opacity: 0; pointer-events: none; }
.sp__one > span:last-child { min-width: 0; overflow-wrap: anywhere; }
.sp__pic { display: grid; place-items: center; flex: none; width: 48px; height: 64px; overflow: hidden; border-radius: var(--km-radius-md); background: var(--km-panel); color: var(--km-muted); }
.sp__pic img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 20%; }
.sp__one b { display: block; font-size: 14px; font-weight: 600; line-height: 20px; color: var(--km-text); }
.sp__one small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
</style>
