<script setup lang="ts">
/** 看成片时改字幕：一次改完一起存，只重新合成，不重拍 */
import { computed, reactive } from 'vue'
import { Captions, LoaderCircle } from 'lucide-vue-next'
import { vNeed } from '@/lib/teamNeed'
import type { StoryJob, StoryLineEdit } from '../../../../../shared/storyVideo'
import StoryDialog from './StoryDialog.vue'
import { languageName, speakerOf, sv } from './storyText'
import { lineEdit, sendable } from './useLineDrafts'

const props = defineProps<{ job: StoryJob; busy: boolean }>()
const emit = defineEmits<{ close: []; save: [edits: StoryLineEdit[]] }>()
const lines = computed(() => props.job.shots.flatMap((shot, i) => (shot.line ? [{ shot, no: i + 1, who: speakerOf(props.job, shot.line) }] : [])))
/** 打开时抄一份，后面怎么刷新都不动正在改的字 */
const form = reactive(Object.fromEntries(props.job.shots.flatMap((shot) => (shot.line ? [[shot.id, { text: shot.line.text, zh: shot.line.zh }]] : []))) as Record<string, { text: string; zh: string }>)
const edits = computed(() => lines.value.flatMap(({ shot }) => lineEdit(shot, form[shot.id]) ?? []))
const empty = computed(() => edits.value.some((edit) => !sendable(edit)))
const desc = computed(() => sv(`lines.desc_${props.job.voice}`) + (props.job.status === 'done' ? sv('final.redoDone') : ''))
const submit = () => { if (edits.value.length && !empty.value && !props.busy) emit('save', edits.value.flatMap((edit) => sendable(edit) ?? [])) }
</script>

<template>
  <StoryDialog wide :title="sv('final.lines')" :desc="desc" :icon="Captions" :busy="busy" :dirty="edits.length > 0" testid="story-lines-dialog" @close="emit('close')">
    <div class="sx">
      <div class="sx__head" aria-hidden="true"><span /><span>{{ languageName(job.language) }}</span><span>{{ sv('lines.zh') }}</span></div>
      <div v-for="{ shot, no, who } in lines" :key="shot.id" class="sx__row">
        <span class="sx__who"><b>{{ no }}</b>{{ who }}</span>
        <textarea v-model="form[shot.id]!.text" class="vg-textarea" rows="2" maxlength="300" :lang="job.language" :aria-label="sv('line.textLabel', { language: languageName(job.language), who })" data-testid="story-lines-text" />
        <textarea v-model="form[shot.id]!.zh" class="vg-textarea" rows="2" maxlength="300" :aria-label="sv('line.zhLabel', { who })" data-testid="story-lines-zh" />
      </div>
    </div>
    <template #foot><span>{{ empty ? sv('line.empty') : sv('lines.foot', { language: languageName(job.language) }) }}</span></template>
    <template #actions>
      <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--primary" data-testid="story-lines-save" :disabled="busy || empty || !edits.length" @click="submit"><LoaderCircle v-if="busy" class="vg-spin" />{{ sv('lines.save') }}</button>
    </template>
  </StoryDialog>
</template>

<style scoped>
.sx { display: grid; gap: 10px; }
.sx__head, .sx__row { display: grid; grid-template-columns: 110px minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: start; }
.sx__head { font-size: 13px; font-weight: 500; line-height: 20px; color: var(--km-body); }
.sx__who { display: flex; align-items: baseline; gap: 8px; padding-top: 9px; font-size: 13px; line-height: 20px; color: var(--km-muted); overflow-wrap: anywhere; }
.sx__who b { font-weight: 600; color: var(--km-text); }
.sx .vg-textarea { width: 100%; }
</style>
