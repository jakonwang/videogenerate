<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Image } from 'lucide-vue-next'
import { LIFE_LOOKS, type BrandCategory } from '../../../../../shared/brandTemplates'
import type { ImageLookRow } from '../../../../../shared/imageResults'
import { brandLookDemo } from './brandDemos'

/** 首图风格：生活照的几种拍法，勾几种就轮着用。上新和店铺商品换图共用 */
const props = defineProps<{ modelValue: string[]; /** 选中的商品有哪些品类 */ categories: BrandCategory[] }>()
const emit = defineEmits<{ 'update:modelValue': [looks: string[]] }>()
const { t } = useI18n()
const lookText = (id: string) => t(`listing.brand.look.${id}`)

const category = ref<BrandCategory>(props.categories[0] || 'bracelet')
watch(() => props.categories, (list) => { if (list.length && !list.includes(category.value)) category.value = list[0] })
const looks = computed(() => LIFE_LOOKS[category.value] || LIFE_LOOKS.other)
/** 没写 = 全部轮着用 */
const isOn = (id: string) => !looks.value.some((look) => props.modelValue.includes(look.id)) || props.modelValue.includes(id)
function toggle(id: string) {
  const ids = looks.value.map((look) => look.id)
  const on = ids.filter(isOn)
  const next = on.includes(id) ? on.filter((entry) => entry !== id) : [...on, id]
  // 至少留一种
  if (!next.length) return
  emit('update:modelValue', [...props.modelValue.filter((entry) => !ids.includes(entry)), ...(next.length === ids.length ? [] : next)])
}

/** 哪种拍法点的人多：数据够了才写 */
const results = ref<ImageLookRow[]>([])
onMounted(async () => { results.value = (await window.api.imageResults?.looks().catch(() => [])) || [] })
const rateOf = (id: string) => {
  const row = results.value.find((entry) => entry.look === id && entry.category === category.value)
  return row?.enough && row.ctr !== undefined ? t('listing.brand.lookRate', { rate: (row.ctr * 100).toFixed(1) }) : ''
}
</script>

<template>
  <div class="lk" data-testid="look-picker">
    <div v-if="categories.length > 1" class="vg-seg vg-seg--sm lk__seg" role="group"><button v-for="item in categories" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': item === category }" :aria-pressed="item === category" @click="category = item">{{ t(`listing.brand.lookFor.${item}`) }}</button></div>
    <div class="lk__grid">
      <button v-for="look in looks" :key="look.id" type="button" class="lk__one" :class="{ 'is-on': isOn(look.id) }" :aria-pressed="isOn(look.id)" :data-testid="`look-${look.id}`" @click="toggle(look.id)">
        <span class="lk__pic"><img v-if="brandLookDemo(category, look.id)" :src="brandLookDemo(category, look.id)" alt="" /><Image v-else :size="22" /></span>
        <i v-if="isOn(look.id)"><Check :size="12" /></i>
        <b>{{ lookText(look.id) }}</b>
        <small v-if="rateOf(look.id)">{{ rateOf(look.id) }}</small>
      </button>
    </div>
  </div>
</template>

<style scoped>
.lk { display: flex; flex-direction: column; gap: 10px; }
.lk__seg { align-self: flex-start; flex-wrap: wrap; }
.lk__grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.lk .lk__one { position: relative; display: flex; flex-direction: column; min-width: 0; padding: 0 0 8px; overflow: hidden; border: 2px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-muted); font: inherit; text-align: center; cursor: pointer; }
.lk .lk__one:hover { border-color: var(--km-control); color: var(--km-text); }
.lk .lk__one.is-on { border-color: var(--km-brand); color: var(--km-text); }
.lk__pic { display: grid; place-items: center; width: 100%; aspect-ratio: 1; background: var(--km-canvas); }
.lk__pic img { display: block; width: 100%; height: 100%; object-fit: cover; }
.lk__one b { padding: 8px 7px 0; text-align: left; font-size: 12px; font-weight: 500; line-height: 1.35; }
.lk__one small { padding: 0 7px; text-align: left; color: var(--km-muted); font-size: 12px; }
.lk__one i { position: absolute; top: 6px; right: 6px; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--km-brand); color: var(--km-ink); }
</style>
