<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, LoaderCircle, Plus } from 'lucide-vue-next'
import { MODEL_GENDERS, type SwapModel } from '../../../../../shared/sceneSwap'
import SwapImage from './SwapImage.vue'

/** 选模特：按来源、性别筛；看全部和删除在「素材管理 · 图片模特」 */
const props = defineProps<{ models: SwapModel[]; selected: string; uploading: boolean }>()
const emit = defineEmits<{ pick: [id: string]; upload: [] }>()
const { t } = useI18n()
const k = (key: string) => t(`ai.sceneSwap.${key}`)

type Filter = 'source' | 'gender'
const filters = ref<Record<Filter, string>>({ source: '', gender: '' })
const rows: Array<{ key: Filter; options: readonly string[] }> = [
  { key: 'source', options: ['system', 'own'] },
  { key: 'gender', options: MODEL_GENDERS },
]
const shown = computed(() =>
  props.models.filter((model) => {
    const { source, gender } = filters.value
    if (source && (source === 'system') !== (model.source === 'system')) return false
    return !gender || model.gender === gender
  }),
)
</script>

<template>
  <div class="models">
    <div v-for="row in rows" :key="row.key" class="models__tabs" role="group" :aria-label="k(`modelFilter.${row.key}`)">
      <button v-for="option in ['', ...row.options]" :key="option" type="button" :class="{ 'is-on': filters[row.key] === option }" :aria-pressed="filters[row.key] === option" @click="filters[row.key] = option">{{ option ? k(`modelOption.${option}`) : k(`modelFilter.${row.key}`) }}</button>
    </div>
    <div class="models__grid">
      <button type="button" class="model__add" :disabled="uploading" @click="emit('upload')">
        <LoaderCircle v-if="uploading" :size="18" class="vg-spin" /><Plus v-else :size="18" />
        <span>{{ k('uploadModel') }}</span><small>{{ k('modelRights') }}</small>
      </button>
      <div v-for="model in shown" :key="model.id" class="model" :class="{ 'is-on': selected === model.id }">
        <button type="button" class="model__pick" :aria-pressed="selected === model.id" @click="emit('pick', model.id)">
          <span class="model__img"><SwapImage :file-id="model.fileId" :alt="model.name" :width="140" /><i v-if="selected === model.id" class="model__check"><Check :size="12" :stroke-width="3" /></i></span>
          <span class="model__name">{{ model.name }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.models { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.models__tabs { display: flex; flex-wrap: wrap; gap: 4px; }
.models__tabs button { height: 28px; padding: 0 10px; border: 0; border-radius: var(--km-radius-sm); background: none; color: var(--km-muted); font-size: 13px; cursor: pointer; }
.models__tabs button:hover { background: var(--km-hover); color: var(--km-text); }
.models__tabs button.is-on { background: var(--km-selected); color: var(--km-brand-text); font-weight: 600; }
.models__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 12px 10px; max-height: 330px; overflow: auto; }
.model { position: relative; min-width: 0; }
.model__pick { display: block; width: 100%; padding: 0; border: 0; background: none; color: var(--theme-text); text-align: left; cursor: pointer; }
.model__img { position: relative; display: block; overflow: hidden; border-radius: 6px; }
.model__img::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--gs-line); pointer-events: none; transition: box-shadow .15s; }
.model__pick:hover .model__img::after { box-shadow: inset 0 0 0 1px var(--theme-text-muted); }
.model.is-on .model__img::after { box-shadow: inset 0 0 0 2px var(--vg-accent); }
.model__check { position: absolute; top: 6px; right: 6px; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--vg-accent); color: var(--theme-on-accent); }
.model__name { display: block; margin-top: 6px; overflow: hidden; color: var(--theme-text-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.model.is-on .model__name { color: var(--theme-text); }
.model__add { display: flex; flex-direction: column; gap: 6px; align-items: center; justify-content: center; align-self: start; width: 100%; aspect-ratio: 3 / 4; padding: 6px; border: 0; border-radius: 6px; background: var(--gs-well); color: var(--theme-text-secondary); font-size: 12px; cursor: pointer; }
.model__add small { color: var(--theme-text-muted); font-size: 12px; line-height: 1.4; }
.model__add:hover { background: var(--gs-hover); color: var(--theme-text); }
button:focus-visible { outline: 2px solid var(--vg-accent); outline-offset: 2px; }
</style>
