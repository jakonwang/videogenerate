<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ImagePlus, Palette, PenLine, Plus, Trash2, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import type { BrandTemplate } from '../../../../../shared/brandTemplates'
import BrandSceneDialog from './BrandSceneDialog.vue'
import { brandDemo } from './brandDemos'
import { messageOf, type ProgressStore } from './useProgress'

/** 图片风格：品牌名和 Logo、礼盒照片、保修规则，还有做图用的模板。上新、换图、只做图共用 */
const props = defineProps<{ store: ProgressStore }>()
const emit = defineEmits<{ close: []; kit: []; make: [] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)

const kit = computed(() => props.store.brand.value?.kit)
const ready = computed(() => Boolean(kit.value?.updatedAt && kit.value.brandName))
const templates = computed(() => props.store.brand.value?.templates || [])
const imageOf = (template: BrandTemplate) => (template.scenePath ? thumbnailUrl(template.scenePath, 220) : brandDemo(template.id))
const sceneOpen = ref(false)
const error = ref('')
const points = ref<number | null>(null)
const dialog = ref<HTMLElement | null>(null)

async function removeTemplate(template: BrandTemplate) {
  if (!(await askConfirm(k('removeTemplateConfirm', { name: template.name || '' }), { danger: true }))) return
  error.value = ''
  try { await window.api.brandTemplates.removeTemplate(template.id) } catch (cause) { error.value = messageOf(cause) }
  await props.store.load()
}
onMounted(async () => {
  dialog.value?.focus()
  const pricing = await window.api.cloud.pricing().catch(() => null)
  if (pricing?.ok) points.value = pricing.models.find((model) => model.capability === 'image' && model.enabled && model.model === props.store.brand.value?.imageModel)?.points ?? pricing.defaults.points.image
})
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc="!sceneOpen && emit('close')">
    <section ref="dialog" class="vg-dialog vg-dialog--wide isd" role="dialog" aria-modal="true" aria-labelledby="image-style-title" tabindex="-1" data-testid="image-style">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Palette :size="24" /></span><div><h2 id="image-style-title">{{ k('styleTitle') }}</h2><p>{{ k('styleHint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="k('close')" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body isd__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="isd__kit">
          <span class="isd__mark" :class="{ 'has-logo': kit?.wordmarkPath }"><img v-if="kit?.wordmarkPath" :src="thumbnailUrl(kit.wordmarkPath, 160)" alt="" /><b v-else>{{ kit?.brandName || k('kitEmpty') }}</b></span>
          <img v-if="kit?.giftBoxPath" class="isd__gift" :src="thumbnailUrl(kit.giftBoxPath, 80)" :alt="k('giftBox')" :title="k('giftBox')" />
          <small>{{ ready ? k('kitReady', { gift: kit?.giftBoxPath ? k('has') : k('hasNot'), policy: kit?.policyVi ? k('has') : k('hasNot') }) : k('kitHint') }}</small>
          <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !ready }" data-testid="brand-kit-open" @click="emit('kit')"><PenLine :size="15" />{{ ready ? k('kitEdit') : k('kitFill') }}</button>
        </div>
        <div class="isd__head"><h3>{{ k('templatesTitle') }}</h3><p>{{ k('templatesHint') }}</p></div>
        <div class="isd__grid">
          <div v-for="template in templates" :key="template.id" class="isd__one">
            <span><img :src="imageOf(template)" alt="" /><button v-if="!template.builtin" type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('removeTemplate')" :title="k('removeTemplate')" @click="removeTemplate(template)"><Trash2 :size="14" /></button></span>
            <b>{{ template.name || k(`template.${template.id}`) }}</b><small>{{ template.builtin ? k(`templateFor.${template.id}`) : k('mine') }}</small>
          </div>
          <button type="button" class="isd__one isd__new" @click="sceneOpen = true"><Plus :size="20" /><b>{{ k('newTemplate') }}</b><small>{{ k('newTemplateHint') }}</small></button>
        </div>
      </div>
      <footer class="vg-dialog__foot">
        <small class="isd__note">{{ k('makeHint') }}</small>
        <div class="vg-dialog__foot-actions"><button type="button" class="vg-btn" data-testid="style-make" @click="emit('make')"><ImagePlus :size="15" />{{ k('makeOnly') }}</button></div>
      </footer>
    </section>
    <BrandSceneDialog v-if="sceneOpen" :points="points" @close="sceneOpen = false" @created="(sceneOpen = false), store.load()" />
  </div>
</template>

<style scoped>
.isd { outline: none; }
.isd__body { display: flex; flex-direction: column; gap: 16px; }
.isd__kit { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; padding: 12px 14px; border: 1px solid var(--km-line); border-radius: var(--km-radius-lg); }
.isd__kit small { flex: 1; min-width: 160px; color: var(--km-muted); font-size: 13px; }
.isd__mark { display: grid; place-items: center; max-width: 160px; height: 36px; padding: 0 14px; overflow: hidden; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-text); font-size: 14px; }
/* Logo 多半是深色字，只有白底上才看得清 */
.isd__mark.has-logo { background: white; }
.isd__mark img { max-width: 130px; max-height: 26px; object-fit: contain; }
.isd__gift { width: 36px; height: 36px; border-radius: var(--km-radius-md); object-fit: cover; }
.isd__head h3 { margin: 0; color: var(--km-text); font-size: 14px; font-weight: 600; }
.isd__head p { margin: 4px 0 0; color: var(--km-muted); font-size: 13px; }
.isd__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 12px; }
.isd__one { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding: 0 0 10px; overflow: hidden; border: 1px solid var(--km-line); border-radius: var(--km-radius-lg); background: var(--km-panel); color: var(--km-text); font: inherit; text-align: left; }
.isd__one > span { position: relative; display: block; aspect-ratio: 6 / 5; background: var(--km-raised); }
.isd__one img { display: block; width: 100%; height: 100%; object-fit: cover; }
.isd__one > span .vg-icon-btn { position: absolute; top: 6px; right: 6px; background: var(--km-panel); }
.isd__one b { padding: 7px 10px 0; font-size: 13px; font-weight: 600; }
.isd__one small { padding: 0 10px; color: var(--km-muted); font-size: 12px; line-height: 1.45; }
.isd__new { align-items: center; justify-content: center; min-height: 160px; border-style: dashed; border-color: var(--km-control); text-align: center; cursor: pointer; }
.isd__new:hover { background: var(--km-hover); }
.isd__note { color: var(--km-muted); font-size: 13px; }
</style>
