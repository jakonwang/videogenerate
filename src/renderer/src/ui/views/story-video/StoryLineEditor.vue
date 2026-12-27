<script setup lang="ts">
/** 一个镜头的台词：上面是成片语言，下面是中文意思，两句都能改，离开就存 */
import { computed, ref } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import { vNeed } from '@/lib/teamNeed'
import type { StoryJob, StoryShot } from '../../../../../shared/storyVideo'
import { languageName, speakerOf, sv } from './storyText'
import type { LineDrafts } from './useLineDrafts'

const props = defineProps<{ job: StoryJob; shot: StoryShot; drafts: LineDrafts; readonly?: boolean }>()
const root = ref<HTMLElement | null>(null)
const inside = ref(false)
const id = computed(() => props.shot.id)
const draft = computed(() => props.drafts.drafts[id.value])
const text = computed(() => draft.value?.text ?? props.shot.line?.text ?? '')
const zh = computed(() => draft.value?.zh ?? props.shot.line?.zh ?? '')
const isDirty = computed(() => props.drafts.dirty.value.includes(id.value))
const isSaving = computed(() => props.drafts.saving.has(id.value))
const problem = computed(() => (props.drafts.failed.has(id.value) ? sv('line.failed') : props.drafts.isEmpty(id.value) ? sv('line.empty') : ''))
const label = computed(() => { const line = props.shot.line!; return line.mode === 'speak' ? sv('line.says', { who: speakerOf(props.job, line) }) : speakerOf(props.job, line) })
const language = computed(() => languageName(props.job.language))

const save = () => void props.drafts.saveShot(id.value)
function leave(event: FocusEvent) {
  if (root.value?.contains(event.relatedTarget as Node | null)) return
  inside.value = false
  if (isDirty.value) save()
}
/** 回车就是改好了；输入法选字的回车不算 */
function enter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  ;(event.target as HTMLElement).blur()
}
</script>

<template>
  <div v-if="!shot.line" class="le le--none">{{ sv('line.none') }}</div>
  <div v-else-if="readonly" class="le"><small>{{ label }}</small><p :lang="job.language">{{ shot.line.text }}</p><p class="le__zh">{{ shot.line.zh }}</p></div>
  <div v-else ref="root" @focusin="inside = true" @focusout="leave">
    <div class="le is-edit" :class="{ 'is-bad': problem }">
      <small>{{ label }}</small>
      <textarea v-need="'storyVideo.saveLines'" rows="1" maxlength="300" :lang="job.language" :value="text" :title="sv('line.textTip', { language })" :aria-label="sv('line.textLabel', { language, who: speakerOf(job, shot.line) })" data-testid="story-line-text" @input="drafts.type(id, 'text', ($event.target as HTMLTextAreaElement).value)" @keydown.enter="enter" />
      <textarea v-need="'storyVideo.saveLines'" class="le__zh" rows="1" maxlength="300" :value="zh" :title="sv('line.zhTip', { language })" :aria-label="sv('line.zhLabel', { who: speakerOf(job, shot.line) })" data-testid="story-line-zh" @input="drafts.type(id, 'zh', ($event.target as HTMLTextAreaElement).value)" @keydown.enter="enter" />
    </div>
    <!-- 这一行一直占着位置：出现、消失都不会让下面的按钮跳走 -->
    <div class="le__foot" aria-live="polite">
      <span v-if="isSaving"><LoaderCircle :size="12" class="vg-spin" />{{ sv('line.saving') }}</span>
      <span v-else-if="problem" class="is-bad" :title="problem">{{ problem }}</span>
      <span v-else-if="inside || isDirty" :title="sv('line.zhTip', { language })">{{ sv('line.hint') }}</span>
      <button v-if="isDirty && !isSaving" type="button" class="vg-link" data-testid="story-line-save" @click="save">{{ sv('line.save') }}</button>
    </div>
  </div>
</template>

<style scoped>
.le { min-height: 92px; padding: 7px 10px; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); font-size: 13px; line-height: 19px; color: var(--km-text); overflow-wrap: anywhere; }
.le small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
.le p { margin: 0; }
.le.is-edit { border-color: var(--km-control); transition: border-color var(--km-fast) var(--km-ease); }
.le.is-edit:focus-within { border-color: var(--km-brand); }
.le.is-edit.is-bad { border-color: var(--km-danger); }
.le textarea { display: block; width: 100%; padding: 0; overflow: hidden; border: 0; outline: 0; background: none; color: inherit; font: inherit; resize: none; field-sizing: content; }
.le .le__zh { font-size: 12px; line-height: 18px; color: var(--km-muted); }
.le textarea.le__zh:focus { color: var(--km-text); }
.le--none { display: grid; place-items: center; font-size: 12px; color: var(--km-muted); }
.le__foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; height: 18px; margin: 3px 0 -5px; font-size: 12px; line-height: 18px; color: var(--km-muted); }
.le__foot span { display: inline-flex; align-items: center; gap: 5px; min-width: 0; overflow: hidden; white-space: nowrap; }
.le__foot .is-bad { color: var(--km-danger); }
.le__foot .vg-link { flex: none; margin-left: auto; }
</style>
