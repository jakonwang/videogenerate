<script setup lang="ts">
// 选类目：左边一级、右边小类，可以多选。平台类目打开时才读；读不到就只列一级。
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Check, ChevronRight, RefreshCw, Search } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { CREATOR_HUB_MARKET_CATEGORIES } from '../../../../../shared/creatorHub'
import type { CreatorHubMarketCategory } from '../../../../../shared/creatorHubFind'
import { categoryLabel, rememberCategories, subCategoryLabel } from './creatorHubFormat'

const props = defineProps<{ shopId: string; jewelry: boolean }>()
const model = defineModel<string[]>({ required: true })
const { t } = useI18n()

const SELLING = ['605248', '953224']
const NEAR = ['601152', '601450', '824584']
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const searchBox = ref<HTMLInputElement | null>(null)
const open = ref(false)
const loading = ref(false)
const tree = ref<CreatorHubMarketCategory[]>([])
let treeShop = ''
const draft = ref<string[]>([])
const active = ref('')
const q = ref('')

const tops = computed<CreatorHubMarketCategory[]>(() => {
  const read = new Map(tree.value.map((item) => [item.id, item]))
  const known = CREATOR_HUB_MARKET_CATEGORIES.map((item) => read.get(item.id) || { ...item, children: [] })
  const ids = new Set(known.map((item) => item.id))
  return [...known, ...tree.value.filter((item) => item.name && !ids.has(item.id))]
})
const nameOf = (item: { id: string; name: string }) => { const label = categoryLabel(item.id, t); return label === item.id ? item.name : label }
const subsOf = (item?: CreatorHubMarketCategory) => (item?.children || []).filter((child) => child.name).map((child) => ({ id: `${item!.id}:${child.id}`, name: subCategoryLabel(child.name, t), raw: child.name }))
const words = computed(() => q.value.trim().toLowerCase())
const hit = (...names: string[]) => names.some((name) => name.toLowerCase().includes(words.value))
const shownTops = computed(() => (words.value ? tops.value.filter((item) => hit(nameOf(item), item.name) || subsOf(item).some((sub) => hit(sub.name, sub.raw))) : tops.value))
const groups = computed(() => {
  if (!props.jewelry) return [{ key: '', rows: shownTops.value }]
  const pick = (ids: string[]) => shownTops.value.filter((item) => ids.includes(item.id))
  return [
    { key: 'selling', rows: pick(SELLING) },
    { key: 'near', rows: pick(NEAR) },
    { key: 'other', rows: shownTops.value.filter((item) => ![...SELLING, ...NEAR].includes(item.id)) },
  ].filter((group) => group.rows.length)
})
const current = computed(() => shownTops.value.find((item) => item.id === active.value) || shownTops.value[0])
const subs = computed(() => {
  const all = subsOf(current.value)
  if (!words.value || !current.value || hit(nameOf(current.value), current.value.name)) return all
  return all.filter((sub) => hit(sub.name, sub.raw))
})
const countOf = (id: string) => draft.value.filter((item) => item === id || item.startsWith(`${id}:`)).length
const text = computed(() => (model.value.length ? model.value.map((id) => categoryLabel(id, t)).join(' · ') : t('creatorHub.find.allCategories')))

function toggleAll(id: string) {
  draft.value = draft.value.includes(id) ? draft.value.filter((item) => item !== id) : [...draft.value.filter((item) => !item.startsWith(`${id}:`)), id]
}
function toggleSub(id: string) {
  const top = id.split(':')[0]
  draft.value = draft.value.includes(id) ? draft.value.filter((item) => item !== id) : [...draft.value.filter((item) => item !== top), id]
}

async function loadTree() {
  const shopId = props.shopId
  if (treeShop === shopId && tree.value.length) return
  tree.value = []
  loading.value = true
  try {
    const value = await window.api.tiktokCreatorHub.marketMeta({ shopId, categories: true })
    if (shopId !== props.shopId) return
    tree.value = value.categories || []
    treeShop = shopId
    rememberCategories(tree.value)
  } catch { /* 读不到小类就只列一级 */ } finally { if (shopId === props.shopId) loading.value = false }
}
async function show() {
  if (open.value) { close(); return }
  draft.value = [...model.value]
  q.value = ''
  active.value = draft.value[0]?.split(':')[0] || (props.jewelry ? SELLING[0] : tops.value[0]?.id || '')
  open.value = true
  void loadTree()
  await nextTick()
  searchBox.value?.focus()
}
function close(focus = false) {
  open.value = false
  if (focus) trigger.value?.focus()
}
function done() {
  model.value = [...draft.value]
  close(true)
}
function outside(event: MouseEvent) {
  if (!root.value?.contains(event.target as Node)) close()
}
watch(open, (value) => { if (value) document.addEventListener('mousedown', outside); else document.removeEventListener('mousedown', outside) })
watch(() => props.shopId, () => close())
onBeforeUnmount(() => document.removeEventListener('mousedown', outside))
</script>

<template>
  <div ref="root" class="cf-cat" @keydown.esc="open && ($event.stopPropagation(), close(true))">
    <button ref="trigger" type="button" class="vg-select cf-cat__btn" :class="{ 'is-open': open }" :aria-expanded="open" aria-haspopup="dialog" :title="text" data-testid="creator-hub-category" @click="show"><span>{{ text }}</span></button>
    <div v-if="open" class="cf-cat__pop" role="dialog" :aria-label="t('creatorHub.discover.category')" data-testid="creator-hub-category-menu">
      <div class="cf-cat__head">
        <label class="vg-search"><Search :size="15" /><input ref="searchBox" v-model="q" class="vg-input" :placeholder="t('creatorHub.find.catPick.search')" :aria-label="t('creatorHub.find.catPick.search')" /></label>
      </div>
      <div class="cf-cat__cols">
        <div class="cf-cat__col">
          <template v-for="group in groups" :key="group.key">
            <small v-if="group.key">{{ t(`creatorHub.find.catPick.${group.key}`) }}</small>
            <button v-for="item in group.rows" :key="item.id" type="button" class="cf-cat__it" :class="{ 'is-on': current?.id === item.id }" :aria-current="current?.id === item.id" @click="active = item.id">
              <span>{{ nameOf(item) }}</span><em v-if="countOf(item.id)">{{ t('creatorHub.find.catPick.picked', { n: countOf(item.id) }) }}</em><ChevronRight :size="14" />
            </button>
          </template>
          <p v-if="!shownTops.length">{{ t('creatorHub.find.catPick.none') }}</p>
        </div>
        <div v-if="current" class="cf-cat__col">
          <small>{{ t('creatorHub.find.catPick.subs', { name: nameOf(current) }) }}</small>
          <button type="button" class="cf-cat__it" :class="{ 'is-on': draft.includes(current.id) }" :aria-pressed="draft.includes(current.id)" @click="toggleAll(current.id)"><span>{{ t('creatorHub.find.catPick.all', { name: nameOf(current) }) }}</span><Check v-if="draft.includes(current.id)" :size="15" /></button>
          <button v-for="sub in subs" :key="sub.id" type="button" class="cf-cat__it" :class="{ 'is-on': draft.includes(sub.id) }" :aria-pressed="draft.includes(sub.id)" @click="toggleSub(sub.id)"><span>{{ sub.name }}</span><Check v-if="draft.includes(sub.id)" :size="15" /></button>
          <p v-if="loading"><RefreshCw :size="14" class="vg-spin" />{{ t('creatorHub.find.catPick.loading') }}</p>
          <p v-else-if="!current.children.length">{{ t('creatorHub.find.catPick.noSubs') }}</p>
        </div>
      </div>
      <div class="cf-cat__foot">
        <span class="vg-muted">{{ t('creatorHub.find.catPick.multi') }}</span>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="!draft.length" @click="draft = []">{{ t('creatorHub.outreach.bar.clear') }}</button>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" data-testid="creator-hub-category-done" @click="done">{{ t('creatorHub.find.catPick.done') }}</button>
      </div>
    </div>
  </div>
</template>
