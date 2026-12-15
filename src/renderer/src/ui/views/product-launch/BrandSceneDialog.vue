<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ImagePlus, LayoutTemplate, LoaderCircle, Sparkles, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'

/** 自己做一个模板：写一句场景（可加参考照片）→ AI 出一张空场景，存进模板库 */
defineProps<{ points: number | null }>()
const emit = defineEmits<{ close: []; created: [id: string] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)

const IDEAS = ['pearl', 'night', 'wood', 'festival'] as const
const name = ref('')
const description = ref('')
const referencePath = ref('')
const busy = ref(false)
const error = ref('')

async function pick() {
  const paths = (await window.api.pickFiles({ title: k('scene.reference'), filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }], multiple: false })) as string[]
  if (paths?.[0]) referencePath.value = paths[0]
}
function useIdea(idea: string) {
  description.value = k(`scene.idea.${idea}`)
  if (!name.value.trim()) name.value = k(`scene.ideaName.${idea}`)
}
async function create() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const template = await window.api.brandTemplates.createTemplate({ name: name.value, description: description.value, referencePath: referencePath.value || undefined })
    emit('created', template.id)
  } catch (cause) {
    error.value = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="!busy && emit('close')" @keydown.esc="!busy && emit('close')">
    <section class="vg-dialog" role="dialog" aria-modal="true" aria-labelledby="brand-scene-title" data-testid="brand-scene">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><LayoutTemplate :size="26" /></span><div><h2 id="brand-scene-title">{{ k('newTemplate') }}</h2><p>{{ k('scene.hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="k('close')" :disabled="busy" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <label class="vg-field"><span class="vg-field__label">{{ k('scene.name') }}</span><input v-model="name" class="vg-input" maxlength="20" :placeholder="k('scene.namePlaceholder')" /></label>
        <label class="vg-field"><span class="vg-field__label">{{ k('scene.description') }}</span><textarea v-model="description" class="vg-textarea" rows="3" maxlength="600" :placeholder="k('scene.descriptionPlaceholder')" /></label>
        <div class="bsd__ideas"><button v-for="idea in IDEAS" :key="idea" type="button" class="vg-chip" @click="useIdea(idea)">{{ k(`scene.ideaName.${idea}`) }}</button></div>
        <div class="bsd__ref">
          <button type="button" class="bsd__drop" :aria-label="k('scene.reference')" @click="pick"><img v-if="referencePath" :src="thumbnailUrl(referencePath, 160)" alt="" /><ImagePlus v-else :size="20" /></button>
          <span><b>{{ k('scene.reference') }}</b><small>{{ k('scene.referenceHint') }}</small><button v-if="referencePath" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="referencePath = ''">{{ k('remove') }}</button></span>
        </div>
      </div>
      <footer class="vg-dialog__foot">
        <small class="bsd__cost">{{ busy ? k('scene.wait') : points === null ? '' : k('scene.cost', { points }) }}</small>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :disabled="busy" @click="emit('close')">{{ k('cancel') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="busy || !name.trim() || (!description.trim() && !referencePath)" @click="create"><LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ k('scene.create') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bsd__ideas { display: flex; flex-wrap: wrap; gap: 8px; margin-top: -6px; }
.bsd__ideas .vg-chip { border: 1px solid var(--theme-border-control); cursor: pointer; }
.bsd__ref { display: flex; align-items: center; gap: 14px; }
.bsd__ref span { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; font-size: 13px; color: var(--theme-text); }
.bsd__ref small, .bsd__cost { font-size: 12px; line-height: 1.5; color: var(--theme-text-muted); }
.bsd__drop { display: grid; place-items: center; width: 92px; height: 92px; flex-shrink: 0; padding: 0; overflow: hidden; border: 1.5px dashed var(--theme-border-control); border-radius: 10px; background: var(--theme-input); color: var(--theme-accent); cursor: pointer; }
.bsd__drop img { width: 100%; height: 100%; object-fit: cover; }
</style>
