<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { ut } from '@/lib/uiText'
import { computed, ref } from 'vue'
import { Copy, Download, Ellipsis, Eye, ListChecks, Loader2, Package, Pencil, Play, Plus, Search, Sparkles, Star, Trash2, X } from 'lucide-vue-next'
import { runStage, type SourcingRun, type SourcingRunStage, type SourcingSourceKind } from '../../../../../../shared/sourcingPick'
import { vFloatMenu } from '../floatMenu'
import PrPageHead from '../PrPageHead.vue'
import { clockOf, groupByDay } from '../productResearchUtils'
import { SOURCE_STYLE, runTitle as title } from './sourceStyle'

/** 挑款记录：一眼看出每次挑到了什么、下一步该做什么 */
const props = defineProps<{ runs: SourcingRun[]; busyId: string }>()
const emit = defineEmits<{
  create: []
  open: [run: SourcingRun, pickedOnly: boolean]
  resume: [run: SourcingRun]
  again: [run: SourcingRun]
  rename: [run: SourcingRun]
  export: [run: SourcingRun]
  scheme: [run: SourcingRun]
  remove: [runs: SourcingRun[]]
}>()

const SOURCE_NAME: Record<SourcingSourceKind, string> = {
  feishu: '飞书表格', excel: 'Excel', '1688shop': '1688 店铺', '1688search': '1688 搜索', douyinshop: '抖音店铺', feigua: '飞瓜',
  chanmama: '蝉妈妈', taobaoshop: '淘宝店铺', taobao: '淘宝搜索', aliexpress: 'AliExpress',
}
const STAGES: Array<{ key: SourcingRunStage; label: string }> = [
  { key: 'running', get label() { return ut('k_1c27117cc2f3') } },
  { key: 'stopped', get label() { return ut('k_a469eaa47a4e') } },
  { key: 'todo', get label() { return ut('k_03dc141ac08a') } },
  { key: 'picked', get label() { return ut('k_bf6b043d3858') } },
]

const stage = ref<SourcingRunStage | 'all'>('all')
const source = ref<SourcingSourceKind | ''>('')
const keyword = ref('')
const menuId = ref('')
const selecting = ref(false)
const selected = ref<string[]>([])

const stageCounts = computed(() => {
  const counts = { running: 0, stopped: 0, todo: 0, picked: 0 }
  for (const run of props.runs) counts[runStage(run)] += 1
  return counts
})
// 没有的状态不显示；正选着的那个就算变成 0 也留着，免得按钮突然消失
const stages = computed(() => STAGES.filter((item) => stageCounts.value[item.key] || stage.value === item.key))
const sources = computed(() => [...new Set(props.runs.map((run) => run.source.kind))])

const filtered = computed(() => {
  const words = keyword.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return props.runs.filter((run) => {
    if (stage.value !== 'all' && runStage(run) !== stage.value) return false
    if (source.value && run.source.kind !== source.value) return false
    const text = `${run.name} ${run.source.label} ${run.source.input}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
})

const groups = computed(() => groupByDay(filtered.value))

const fileSrc = (path: string) => `vg://file?path=${encodeURIComponent(path)}`
const thumbs = (run: SourcingRun) => (run.topImages?.length ? run.topImages : run.profile.sampleImages.slice(0, 1)).slice(0, 4)
const progress = (run: SourcingRun) => (run.toScore ? Math.min(100, Math.round((run.scored / run.toScore) * 100)) : 0)
const best = (run: SourcingRun) => (run.topScore === undefined ? '' : ut('k_d36e3ac62110', [run.topScore]))

function result(run: SourcingRun): { text: string; detail: string; tone: string } {
  const scored = `扫描 ${run.total} 款 · 评分 ${run.scored} 款`
  switch (runStage(run)) {
    case 'running': return { text: run.stageText || ut('k_1c27117cc2f3'), detail: run.toScore ? ut('k_bc39b226a655', [run.scored, run.toScore]) : ut('k_9feb8ad906f8', [run.total]), tone: 'blue' }
    case 'stopped': return {
      text: run.status === 'failed' ? ut('k_ad118b224619') : run.status === 'cancelled' ? ut('k_75dddf524e4c') : ut('k_a469eaa47a4e'),
      detail: run.error || (run.toScore ? ut('k_f8290a185304', [run.scored, run.toScore]) : ut('k_6426367548f1')),
      tone: run.status === 'failed' ? 'red' : 'amber',
    }
    case 'picked': return { text: run.schemeCount ? ut('k_036a6006cdd4', [run.picked]) : ut('k_5fbf85ceca08', [run.picked]), detail: `${scored}${best(run)}`, tone: 'green' }
    default: return { text: ut('k_03dc141ac08a'), detail: `${scored}${best(run)}`, tone: 'muted' }
  }
}

function openRun(run: SourcingRun) {
  if (selecting.value) return toggle(run.id)
  emit('open', run, false)
}
function toggle(id: string) {
  selected.value = selected.value.includes(id) ? selected.value.filter((item) => item !== id) : [...selected.value, id]
}
function stopSelecting() {
  selecting.value = false
  selected.value = []
}
const chosen = computed(() => filtered.value.filter((run) => selected.value.includes(run.id)))
const allChosen = computed(() => Boolean(filtered.value.length) && chosen.value.length === filtered.value.length)
function toggleAll() {
  selected.value = allChosen.value ? [] : filtered.value.map((run) => run.id)
}
function menu(action: () => void) {
  menuId.value = ''
  action()
}
function resetFilters() {
  stage.value = 'all'
  source.value = ''
  keyword.value = ''
}
</script>

<template>
  <section class="sp-card">
    <PrPageHead :icon="Sparkles" :title="ut('k_a68e48414e7d')" :desc="ut('k_81caa1acb884')" tone="green">
      <slot name="cost" />
      <button class="prd-btn prd-btn--primary" data-testid="sp-new" @click="emit('create')"><Plus :size="15" />{{ ut('k_935570fc7df5') }}</button>
    </PrPageHead>

    <div v-if="!runs.length" class="spr-empty">{{ ut('k_ab512a4d5d12') }}</div>
    <template v-else>
      <div v-if="!selecting" class="spr-tools">
        <button class="sp-chip" :class="{ 'is-on': stage === 'all' }" @click="stage = 'all'">{{ ut('k_fc009286438c', [runs.length]) }}</button>
        <button v-for="item in stages" :key="item.key" class="sp-chip" :class="{ 'is-on': stage === item.key }" :data-testid="`sp-stage-${item.key}`" @click="stage = item.key">{{ item.label }} {{ stageCounts[item.key] }}</button>
        <div class="sp-bar__r">
          <label class="prd-search"><Search :size="14" /><input v-model="keyword" class="prd-input prd-input--sm spr-search" :placeholder="ut('k_2332976fe498')" :aria-label="ut('k_a756c7c503d9')" data-testid="sp-run-search" /></label>
          <select v-if="sources.length > 1" v-model="source" class="prd-select prd-select--sm" :aria-label="ut('k_f4927f3965bb')" data-testid="sp-run-source">
            <option value="">{{ ut('k_a97c4c597cbb') }}</option>
            <option v-for="kind in sources" :key="kind" :value="kind">{{ SOURCE_NAME[kind] || kind }}</option>
          </select>
          <button class="prd-btn prd-btn--outline prd-btn--sm" data-testid="sp-run-select" @click="selecting = true"><ListChecks :size="14" />{{ ut('k_362aedce377d') }}</button>
        </div>
      </div>
      <div v-else class="spr-tools">
        <label class="spr-all"><input type="checkbox" :checked="allChosen" @change="toggleAll" />{{ ut('k_3e44b2a93338') }}</label>
        <span class="sp-muted">{{ ut('k_93c0c95c7e4b', [chosen.length]) }}</span>
        <div class="sp-bar__r">
          <button class="prd-btn prd-btn--danger prd-btn--sm" :disabled="!chosen.length" data-testid="sp-run-remove-many" @click="emit('remove', chosen)"><Trash2 :size="13" />{{ ut('k_3755f56f2f83') }}</button>
          <button class="prd-btn prd-btn--outline prd-btn--sm" @click="stopSelecting"><X :size="13" />{{ ut('k_33246f6a5e5b') }}</button>
        </div>
      </div>

      <div v-if="!filtered.length" class="spr-empty">{{ ut('k_1911830559dd') }} <button class="prd-btn prd-btn--soft prd-btn--sm" @click="resetFilters">{{ ut('k_9fb7cd7753af') }}</button></div>
      <div v-for="group in groups" :key="group.day" class="spr-group">
        <h4>{{ group.day }}</h4>
        <div v-for="run in group.items" :key="run.id" class="spr-run" :class="{ 'is-selected': selecting && selected.includes(run.id), 'is-selecting': selecting }" data-testid="sp-run" @click="openRun(run)">
          <input v-if="selecting" type="checkbox" :checked="selected.includes(run.id)" :aria-label="ut('k_848e2fadcfb8', [title(run)])" @click.stop="toggle(run.id)" />
          <div class="spr-thumbs">
            <img v-for="path in thumbs(run)" :key="path" :src="fileSrc(path)" alt="" loading="lazy" />
          </div>
          <div class="spr-name">
            <b><button :title="run.name" @click.stop="openRun(run)">{{ title(run) }}</button><span v-if="run.origin" class="sp-from" :title="run.origin.label">{{ ut('k_a3ea9fde49b2') }}</span></b>
            <small :title="run.source.label"><i :style="{ background: SOURCE_STYLE[run.source.kind]?.color }">{{ SOURCE_STYLE[run.source.kind]?.mark }}</i><span>{{ run.source.label }}</span></small>
          </div>
          <div class="spr-result">
            <b :class="`is-${result(run).tone}`"><Loader2 v-if="runStage(run) === 'running'" :size="13" class="prd-spin" /><span :title="result(run).text">{{ result(run).text }}</span></b>
            <small :title="result(run).detail">{{ result(run).detail }}</small>
            <div v-if="runStage(run) === 'running' || (runStage(run) === 'stopped' && run.toScore)" class="spr-progress"><i :style="{ width: `${progress(run)}%` }" /></div>
          </div>
          <div class="spr-when"><span>{{ clockOf(run.createdAt) }}</span><small v-if="run.dataCost?.fen">{{ ut('k_1b25dfffbbbe', [(run.dataCost.fen / 100).toFixed(2)]) }}</small></div>
          <div v-if="!selecting" class="spr-acts" @click.stop>
            <button v-if="runStage(run) === 'stopped'" class="prd-btn prd-btn--soft prd-btn--sm" :disabled="busyId === run.id" data-testid="sp-run-resume" v-need="['research', 'spendPoints']" @click="emit('resume', run)"><Play :size="13" />{{ ut('k_4a5ab860df7a') }}</button>
            <button v-else-if="runStage(run) === 'todo'" class="prd-btn prd-btn--soft prd-btn--sm" @click="emit('open', run, false)"><Star :size="13" />{{ ut('k_db93d68eb6cc') }}</button>
            <button v-else-if="runStage(run) === 'picked'" class="prd-btn prd-btn--outline prd-btn--sm" data-testid="sp-run-picked" @click="emit('open', run, true)"><Eye :size="13" />{{ ut('k_f0758285dba1') }}</button>
            <button v-else class="prd-btn prd-btn--outline prd-btn--sm" @click="emit('open', run, false)"><Eye :size="13" />{{ ut('k_98f1e74d6d70') }}</button>
            <div class="prd-menu-wrap">
              <button class="prd-icon-btn" :title="ut('k_9b0c6c7858bf')" :aria-label="ut('k_9b0c6c7858bf')" :disabled="busyId === run.id" data-testid="sp-run-more" @click="menuId = menuId === run.id ? '' : run.id"><Loader2 v-if="busyId === run.id" :size="15" class="prd-spin" /><Ellipsis v-else :size="16" /></button>
              <template v-if="menuId === run.id">
                <div class="spr-mask" @click="menuId = ''" />
                <div v-float-menu class="prd-menu">
                  <button v-if="run.picked" @click="menu(() => emit('scheme', run))"><Package :size="14" />{{ ut('k_2110f77cab25') }}</button>
                  <button :disabled="!run.scored" v-need="'exportDelete'" @click="menu(() => emit('export', run))"><Download :size="14" />{{ ut('k_8fbdc64d73c1') }}</button>
                  <button data-testid="sp-run-again" @click="menu(() => emit('again', run))"><Copy :size="14" />{{ ut('k_3da68e08245b') }}</button>
                  <button data-testid="sp-run-rename" @click="menu(() => emit('rename', run))"><Pencil :size="14" />{{ ut('k_4d91317639e1') }}</button>
                  <button class="danger" data-testid="sp-run-remove" @click="menu(() => emit('remove', [run]))"><Trash2 :size="14" />{{ ut('k_3755f56f2f83') }}</button>
                </div>
              </template>
            </div>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>
