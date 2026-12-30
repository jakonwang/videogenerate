<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Images, Plus, Star, Trash2, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { BRAND_CATEGORIES, BRAND_SHOTS, type BrandItemView } from '../../../../../shared/brandTemplates'
import { shopMarketOf } from '../../../../../shared/shopMarket'
import { BRAND_MAX_PARTS, lineupOf, planBrandShots, type BrandLineup, type BrandOption } from '../../../../../shared/brandLineup'

/** 批量做图 · 看一眼 AI 认得对不对：有几种颜色、每种用哪几张照片、一套几件；不对就改，再开始出图 */
const props = defineProps<{ item: BrandItemView; hasGiftBox: boolean; points: number | null; busy: boolean }>()
const emit = defineEmits<{ close: []; confirm: [input: { id: string; lineup: BrandLineup; giftBox: boolean }] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.lineup.${key}`, params)

const onImage = computed(() => k('nameVi', { lang: t(`ai.launch.lang.${shopMarketOf(props.item.market)}`) }))
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
/** 只认出一种的，也按同一张表改 */
const start = plain(props.item.lineup?.options.length ? props.item.lineup : lineupOf(props.item))
if (start.options.length === 1 && !start.options[0].name) start.options[0].name = k('only')
const lineup = ref<BrandLineup>(start)
const giftBox = ref(props.item.giftBox && props.hasGiftBox)
/** 正在给哪一种挑照片 */
const picking = ref(lineup.value.options.find((option) => option.kind !== 'pack')?.id || '')

const drawn = computed(() => lineup.value.options.filter((option) => option.kind !== 'pack'))
const current = computed(() => lineup.value.options.find((option) => option.id === picking.value && option.kind !== 'pack'))
const planned = computed(() => planBrandShots({
  templateIds: props.item.wants?.templateIds || Object.values(props.item.shots).filter((shot) => shot.shot === 'cover').map((shot) => shot.templateId),
  shots: props.item.wants?.shots || BRAND_SHOTS,
  giftBox: giftBox.value,
  lineup: { ...lineup.value, set: lineup.value.parts.length > 1 },
}))
const total = computed(() => Object.keys(planned.value).length)
const problem = computed(() => {
  if (!drawn.value.length) return k('needOne')
  if (lineup.value.options.some((option) => !option.name.trim())) return k('needName')
  const bare = drawn.value.find((option) => !option.photos.length)
  return bare ? k('needPhoto', { name: bare.name }) : ''
})

function togglePhoto(path: string) {
  const option = current.value
  if (!option) return
  if (option.photos.includes(path)) option.photos = option.photos.filter((item) => item !== path)
  else option.photos = [...option.photos, path].slice(-3)
}
function add() {
  const id = `o${Math.max(0, ...lineup.value.options.map((option) => Number(option.id.slice(1)) || 0)) + 1}`
  lineup.value.options.push({ id, name: '', nameVi: '', kind: 'color', look: '', photos: [], valueIds: [] })
  picking.value = id
}
function remove(option: BrandOption) {
  lineup.value.options = lineup.value.options.filter((item) => item !== option)
  if (picking.value === option.id) picking.value = drawn.value[0]?.id || ''
}
/** 排第一的做首图 */
function makeMain(option: BrandOption) {
  lineup.value.options = [option, ...lineup.value.options.filter((item) => item !== option)]
}
function rename(option: BrandOption) {
  // 名字改了，给出图用的英文描述就对不上了：用新名字
  const before = start.options.find((item) => item.id === option.id)
  if (!before || before.name !== option.name) option.look = option.name.trim()
}
const addPart = () => lineup.value.parts.push({ category: 'bracelet', subject: '', photos: [] })
const changePart = (index: number) => { lineup.value.parts[index].subject = ''; lineup.value.parts[index].sizeMm = undefined }
const confirm = () => emit('confirm', { id: props.item.id, lineup: plain({ ...lineup.value, set: lineup.value.parts.length > 1 }), giftBox: giftBox.value })
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="!busy && emit('close')" @keydown.esc="!busy && emit('close')">
    <section class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="brand-lineup-title" data-testid="brand-lineup">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Images :size="26" /></span><div><h2 id="brand-lineup-title">{{ k('title') }}</h2><p>{{ k('hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="t('listing.brand.close')" :disabled="busy" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body">
        <section class="bld__block">
          <h3>{{ k('options') }}</h3>
          <ul class="bld__options">
            <li v-for="(option, index) in lineup.options" :key="option.id" :class="{ 'is-on': option.id === picking && option.kind !== 'pack', 'is-off': option.kind === 'pack' }" data-testid="brand-lineup-option">
              <button type="button" class="bld__photos" :disabled="option.kind === 'pack'" :aria-label="k('pickPhotos', { name: option.name })" @click="picking = option.id">
                <img v-for="path in option.photos.slice(0, 3)" :key="path" :src="thumbnailUrl(path, 100)" alt="" />
                <small v-if="!option.photos.length">{{ k('noPhoto') }}</small>
              </button>
              <input v-model="option.name" class="vg-input vg-input--sm" maxlength="20" :placeholder="k('namePlaceholder')" :aria-label="k('name')" @change="rename(option)" />
              <input v-model="option.nameVi" class="vg-input vg-input--sm" maxlength="24" :placeholder="onImage" :aria-label="onImage" />
              <select v-model="option.kind" class="vg-select vg-select--sm" :aria-label="k('kind')"><option value="color">{{ k('kindColor') }}</option><option value="style">{{ k('kindStyle') }}</option><option value="pack">{{ k('kindPack') }}</option></select>
              <span v-if="index === 0 && option.kind !== 'pack'" class="km-tag">{{ k('main') }}</span>
              <button v-else-if="option.kind !== 'pack'" type="button" class="vg-icon-btn vg-icon-btn--sm" :title="k('makeMain')" :aria-label="k('makeMain')" @click="makeMain(option)"><Star :size="14" /></button>
              <span v-else />
              <button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="t('listing.brand.remove')" :aria-label="t('listing.brand.remove')" :disabled="lineup.options.length < 2" @click="remove(option)"><Trash2 :size="14" /></button>
            </li>
          </ul>
          <button type="button" class="vg-btn vg-btn--sm bld__add" @click="add"><Plus :size="14" />{{ k('addOption') }}</button>
        </section>

        <section v-if="current" class="bld__block">
          <h3>{{ k('photosOf', { name: current.name || k('unnamed') }) }}</h3>
          <div class="bld__pool">
            <button v-for="path in item.sourceImages" :key="path" type="button" :class="{ 'is-on': current.photos.includes(path) }" :aria-pressed="current.photos.includes(path)" @click="togglePhoto(path)"><img :src="thumbnailUrl(path, 160)" alt="" /><em v-if="current.photos.includes(path)"><Check :size="12" /></em></button>
          </div>
        </section>

        <section class="bld__block">
          <h3>{{ k('parts') }}</h3>
          <div class="bld__parts">
            <span v-for="(part, index) in lineup.parts" :key="index" class="bld__part">
              <select v-model="part.category" class="vg-select vg-select--sm" :aria-label="k('part')" @change="changePart(index)"><option v-for="category in BRAND_CATEGORIES" :key="category" :value="category">{{ k(`category.${category}`) }}</option></select>
              <button v-if="lineup.parts.length > 1" type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="t('listing.brand.remove')" :title="t('listing.brand.remove')" @click="lineup.parts.splice(index, 1)"><X :size="14" /></button>
            </span>
            <button v-if="lineup.parts.length < BRAND_MAX_PARTS" type="button" class="vg-btn vg-btn--sm" data-testid="brand-lineup-add-part" @click="addPart"><Plus :size="14" />{{ k('addPart') }}</button>
          </div>
        </section>

        <label class="bld__gift"><span><b>{{ t('listing.brand.giftBox') }}</b><small>{{ hasGiftBox ? k('giftHint') : t('listing.brand.giftBoxNone') }}</small></span>
          <button type="button" class="vg-switch" :class="{ 'is-on': giftBox }" role="switch" :aria-checked="giftBox" :aria-label="t('listing.brand.giftBox')" :disabled="!hasGiftBox" @click="giftBox = !giftBox"><span class="vg-switch__track"></span></button>
        </label>
      </div>
      <footer class="vg-dialog__foot">
        <small class="bld__cost" :class="{ 'is-bad': problem }" data-testid="brand-lineup-total">{{ problem || k(item.awaiting ? 'total' : 'totalAgain', { count: total }) }}<template v-if="!problem && points !== null"> · {{ t('listing.brand.pointsAbout', { points: points * total }) }}</template></small>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :disabled="busy" @click="emit('close')">{{ t('listing.brand.cancel') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="busy || Boolean(problem)" data-testid="brand-lineup-confirm" @click="confirm">{{ k(item.awaiting ? 'start' : 'save') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bld__block { display: flex; flex-direction: column; gap: 10px; }
.bld__block h3 { margin: 0; font-size: 14px; font-weight: 600; color: var(--km-text); }
.bld__options { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.bld__options li { display: grid; grid-template-columns: 148px minmax(0, 1fr) minmax(0, 1fr) 132px 44px 32px; align-items: center; justify-items: stretch; gap: 8px; padding: 8px; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); }
.bld__options li.is-on { border-color: var(--km-brand); }
.bld__options li.is-off .bld__photos { opacity: .45; }
.bld__options .km-tag { justify-self: center; white-space: nowrap; }
.bld__photos { display: flex; align-items: center; gap: 4px; min-height: 44px; padding: 0; border: 0; background: none; color: var(--km-muted); font: inherit; cursor: pointer; }
.bld__photos:disabled { cursor: default; }
.bld__photos img { width: 44px; height: 44px; border-radius: var(--km-radius-sm); object-fit: cover; background: var(--km-raised); }
.bld__photos small { font-size: 12px; }
.bld__add { align-self: flex-start; }
.bld__pool { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 8px; }
.bld__pool button { position: relative; padding: 0; overflow: hidden; border: 2px solid transparent; border-radius: var(--km-radius-md); background: var(--km-raised); cursor: pointer; }
.bld__pool button.is-on { border-color: var(--km-brand); }
.bld__pool img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; }
.bld__pool em { position: absolute; top: 4px; right: 4px; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--km-brand); color: var(--km-ink); }
.bld__parts, .bld__part { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bld__part { gap: 4px; }
.bld__part .vg-select { width: 120px; }
.bld__gift { display: flex; align-items: center; justify-content: space-between; gap: 16px; font-size: 14px; color: var(--km-text); }
.bld__gift > span { display: flex; flex-direction: column; gap: 4px; }
.bld__gift b { font-weight: 600; }
.bld__gift small, .bld__cost { font-size: 12px; line-height: 1.5; color: var(--km-muted); }
.bld__cost.is-bad { color: var(--km-warning); }
@media (max-width: 760px) { .bld__options li { grid-template-columns: 1fr 1fr; } }
</style>
