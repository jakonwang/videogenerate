<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, onMounted, ref, watch } from 'vue'
import { ArrowDown, ArrowLeft, ArrowRight, Box, Check, CheckCircle2, Circle, Hash, Info, Layers, PenLine, Plus, Tag, Trash2 } from 'lucide-vue-next'
import { useSchemeWorkspace } from './useSchemeWorkspace'
import { isValidProductCode, normalizeProductCode, nextCodes, splitCode, type ProductCodeOverview } from '../../../../../shared/productCode'
import PrPager from './PrPager.vue'
import PrSource from './PrSource.vue'
import PrThumb from './PrThumb.vue'
import PrPromptDialog from './PrPromptDialog.vue'
import PrConfirmDialog from './PrConfirmDialog.vue'
import { CATEGORY_PRESETS, formatNumber, formatPrice, marketOf } from './productResearchUtils'

const ws = useSchemeWorkspace()
const { scheme, candidateRows, keptCount, productEdits } = ws

const checked = ref<string[]>([])
const filter = ref<'all' | 'kept' | 'pending'>('all')
const salesDesc = ref(true)
const page = ref(1)
const pageSize = ref(20)
const prompt = ref<null | 'category' | 'price' | 'selling' | 'customCategory' | 'code'>(null)
const confirmRemove = ref<string[] | null>(null)

const currency = computed(() => marketOf(scheme.value?.market).currency || '本币')
const editMap = computed(() => new Map(productEdits.value.map((item) => [item.resultId, item])))
const edit = (id: string) => editMap.value.get(id) || ws.editFor(id)

// ===== 款号 =====
const codeOverview = ref<ProductCodeOverview | null>(null)
onMounted(async () => { codeOverview.value = await window.api.productCodes?.overview().catch(() => null) ?? null })
const codeCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const row of candidateRows.value) {
    const code = edit(row.id).code
    if (code) counts.set(code, (counts.get(code) || 0) + 1)
  }
  return counts
})
/** 方案一打开时就存在的款号来自别的商品；本方案自己填的不算占用 */
const initialOwn = ref(new Set<string>())
watch(codeOverview, () => { initialOwn.value = new Set(productEdits.value.map((item) => item.code || '').filter(Boolean)) })
function codeProblem(id: string) {
  const code = edit(id).code
  if (!code) return ''
  if (!isValidProductCode(code)) return ut('k_3bb1bb7b8ddf')
  if ((codeCounts.value.get(code) || 0) > 1) return ut('k_bd707ad53c75')
  if (codeOverview.value?.used.includes(code) && !initialOwn.value.has(code)) return ut('k_6db84aeb73c6')
  return ''
}
function setCode(id: string, value: string) {
  ws.setEdits([id], { code: normalizeProductCode(value) })
}
async function autoNumber(value: string) {
  const start = normalizeProductCode(value)
  if (!splitCode(start)) { ws.notify(ut('k_c138d52395d1'), 'error'); return }
  const ids = rows.value.filter((item) => checked.value.includes(item.id) && !edit(item.id).code).map((item) => item.id)
  if (!ids.length) { ws.notify(ut('k_36067e76fd01')); return }
  const reserved = productEdits.value.map((item) => item.code || '').filter(Boolean)
  const codes = window.api.productCodes
    ? await window.api.productCodes.next({ start, count: ids.length, reserved })
    : nextCodes(start, ids.length, reserved)
  ids.forEach((id, index) => ws.setEdits([id], { code: codes[index] }))
  ws.notify(ut('k_639434f9b06d', [codes[0], codes.length > 1 ? ` ~ ${codes[codes.length - 1]}` : '']), 'success')
}
const prefixHint = computed(() => (codeOverview.value?.prefixes || []).filter((item) => item.prefix.endsWith('-')).slice(0, 8).map((item) => `${item.prefix}${item.last}`).join('、'))
const startCode = computed(() => {
  const own = productEdits.value.map((item) => splitCode(item.code)).filter((item): item is NonNullable<typeof item> => Boolean(item))
  const prefix = own[own.length - 1]?.prefix || codeOverview.value?.prefixes[0]?.prefix || 'A-'
  const last = codeOverview.value?.prefixes.find((item) => item.prefix === prefix)?.last || 0
  return `${prefix}${Math.max(last, ...own.filter((item) => item.prefix === prefix).map((item) => item.number)) + 1}`
})

const categories = computed(() => {
  const list = CATEGORY_PRESETS.map((item) => ({ ...item }))
  const known = new Set(list.map((item) => item.value))
  for (const item of productEdits.value) {
    if (item.category && !known.has(item.category)) { known.add(item.category); list.push({ value: item.category, icon: '🏷' }) }
  }
  if (scheme.value?.category && !known.has(scheme.value.category)) list.push({ value: scheme.value.category, icon: '🏷' })
  return list
})

const rows = computed(() => {
  const list = candidateRows.value.filter((item) => {
    if (filter.value === 'kept') return edit(item.id).kept
    if (filter.value === 'pending') return !edit(item.id).kept
    return true
  })
  return list.sort((a, b) => ((b.salesValue || 0) - (a.salesValue || 0)) * (salesDesc.value ? 1 : -1))
})
const paged = computed(() => rows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const pageAllChecked = computed(() => paged.value.length > 0 && paged.value.every((item) => checked.value.includes(item.id)))
const targets = computed(() => (checked.value.length ? checked.value : []))

watch(candidateRows, (list) => {
  const ids = new Set(list.map((item) => item.id))
  checked.value = checked.value.filter((id) => ids.has(id))
})
watch(filter, () => { page.value = 1 })

function togglePage() {
  const ids = paged.value.map((item) => item.id)
  checked.value = pageAllChecked.value ? checked.value.filter((id) => !ids.includes(id)) : [...new Set([...checked.value, ...ids])]
}

function requireChecked() {
  if (checked.value.length) return true
  ws.notify(ut('k_f88b36251bec'))
  return false
}

function openPrompt(kind: 'category' | 'price' | 'selling' | 'code') {
  if (requireChecked()) prompt.value = kind
}

function applyPrompt(value: string) {
  if (prompt.value === 'category') ws.setEdits(targets.value, { category: value })
  if (prompt.value === 'price') ws.setEdits(targets.value, { targetPrice: value })
  if (prompt.value === 'selling') ws.setEdits(targets.value, { sellingPoint: value })
  if (prompt.value === 'code') {
    prompt.value = null
    autoNumber(value).catch((error) => ws.notify(ut('k_061a3404d756', [error instanceof Error ? error.message : String(error)]), 'error'))
    return
  }
  if (prompt.value === 'customCategory') {
    void pickCategory(value)
    prompt.value = null
    return
  }
  ws.notify(ut('k_925fb2ee1130', [targets.value.length]), 'success')
  prompt.value = null
}

function batchKeep(kept: boolean) {
  if (!requireChecked()) return
  ws.setEdits(checked.value, { kept })
  ws.notify(ut('k_70541e958cc2', [kept ? ut('k_9d8bebf4ea96') : ut('k_37d86f5b99eb'), checked.value.length]), 'success')
}

function doRemove() {
  if (!confirmRemove.value) return
  ws.removeCandidates(confirmRemove.value)
  ws.notify(ut('k_eaf81417b4df', [confirmRemove.value.length]))
  checked.value = checked.value.filter((id) => !confirmRemove.value!.includes(id))
  confirmRemove.value = null
}

/** 类目参考：设置为方案默认类目；若有勾选商品，同时应用到勾选商品。 */
async function pickCategory(value: string) {
  await ws.updateScheme({ category: value })
  const blank = candidateRows.value.filter((item) => !edit(item.id).category).map((item) => item.id)
  const apply = checked.value.length ? checked.value : blank
  if (apply.length) ws.setEdits(apply, { category: value })
  ws.notify(checked.value.length ? ut('k_97e45f51e4b3', [apply.length]) : `已设为默认类目${blank.length ? `，并填充 ${blank.length} 个未设置类目的商品` : ''}`, 'success')
}

function matchClass(score: number) {
  return score >= 95 ? 'prd-match--high' : score >= 85 ? 'prd-match--mid' : 'prd-match--low'
}

const keptReady = computed(() => keptCount.value > 0)
const missingInfo = computed(() => candidateRows.value.filter((item) => edit(item.id).kept && (!edit(item.id).category || !edit(item.id).targetPrice)).length)
const promptConfig = computed(() => {
  switch (prompt.value) {
    case 'category': return { title: ut('k_351c189c629c'), label: ut('k_29d65dd81156', [checked.value.length]), kind: 'select' as const, options: categories.value.map((item) => ({ value: item.value, label: item.value })) }
    case 'price': return { title: ut('k_f85aa5ed7cc6'), label: ut('k_5fecbaeb8ac9', [currency.value]), kind: 'input' as const, placeholder: ut('k_a571b2dfeab6') }
    case 'selling': return { title: ut('k_b5b53269ac61'), label: ut('k_8e5edc5cb755'), kind: 'textarea' as const, placeholder: ut('k_018e9377acd2') }
    case 'code': return { title: ut('k_01a74954a0d6'), label: ut('k_b21cf087c8e2'), kind: 'input' as const, placeholder: ut('k_f374ccf97233') }
    case 'customCategory': return { title: ut('k_5fe215024f89'), label: ut('k_db4f9b2ae6f4'), kind: 'input' as const, placeholder: ut('k_1d20ad827373') }
    default: return { title: '', label: '', kind: 'input' as const }
  }
})
</script>

<template>
  <div class="scf">
    <div class="scf-layout">
      <section class="prd-card scf-main">
        <div class="prd-section-head">
          <h2><Box :size="22" />{{ ut('k_469269c658ea') }}</h2>
          <p>{{ ut('k_1c552290187e') }}</p>
          <div class="prd-section-head__right scf-counts">{{ ut('k_47ae32caed64') }}<b>{{ candidateRows.length }}</b> {{ ut('k_bce2ef61514a') }}<span>{{ ut('k_38e197261784') }}<b>{{ keptCount }}</b> {{ ut('k_bce2ef61514a') }}</span></div>
        </div>

        <div class="scf-toolbar">
          <label class="scf-checked"><input type="checkbox" :checked="pageAllChecked" @change="togglePage" />{{ ut('k_f24ddc2bef8f') }} <b>{{ checked.length }}</b> {{ ut('k_64728a772742') }}</label>
          <button class="prd-btn prd-btn--sm" @click="openPrompt('code')"><Hash :size="13" />{{ ut('k_01a74954a0d6') }}</button>
          <button class="prd-btn prd-btn--sm" @click="openPrompt('category')"><Layers :size="13" />{{ ut('k_0d6cdce7d0fb') }}</button>
          <button class="prd-btn prd-btn--sm" @click="openPrompt('price')"><Tag :size="13" />{{ ut('k_638af17cc895') }}</button>
          <button class="prd-btn prd-btn--sm" @click="openPrompt('selling')"><PenLine :size="13" />{{ ut('k_2dbde18654a2') }}</button>
          <div class="prd-seg scf-filter">
            <button class="prd-seg__btn" :class="{ 'is-active': filter === 'all' }" @click="filter = 'all'">{{ ut('k_778fc8f99453') }}</button>
            <button class="prd-seg__btn" :class="{ 'is-active': filter === 'kept' }" @click="filter = 'kept'">{{ ut('k_9d8bebf4ea96') }}</button>
            <button class="prd-seg__btn" :class="{ 'is-active': filter === 'pending' }" @click="filter = 'pending'">{{ ut('k_80b87ff85c42') }}</button>
          </div>
          <button class="prd-btn prd-btn--sm prd-btn--success" @click="batchKeep(true)"><Check :size="13" />{{ ut('k_966cc0b8d735') }}</button>
          <button class="prd-btn prd-btn--sm prd-btn--danger" @click="requireChecked() && (confirmRemove = [...checked])"><Trash2 :size="13" />{{ ut('k_febf2b74af48') }}</button>
        </div>

        <div v-if="candidateRows.length" class="prd-table-wrap">
          <table class="prd-table">
            <thead>
              <tr>
                <th class="chk"><input type="checkbox" :checked="pageAllChecked" :aria-label="ut('k_b82f2ebbd900')" @change="togglePage" /></th>
                <th>#</th><th>{{ ut('k_188d1e2d5f79') }}</th><th>{{ ut('k_47b74133f281') }}</th>
                <th class="num">{{ ut('k_99620280e64f') }}</th>
                <th class="num"><span class="prd-th-sort is-active" @click="salesDesc = !salesDesc">{{ ut('k_31ce1fba3891') }}<ArrowDown :size="11" :style="{ transform: salesDesc ? '' : 'rotate(180deg)' }" /></span></th>
                <th>{{ ut('k_bf7ec78f64bf') }}</th><th>{{ ut('k_683d9d90ea55', [currency]) }}</th><th>{{ ut('k_8e5edc5cb755') }}</th><th class="center">{{ ut('k_860c09072f30') }}</th><th class="center">{{ ut('k_f3ea6d345e2a') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!paged.length"><td colspan="11" class="prd-empty-cell">{{ ut('k_37a47c29169f') }}</td></tr>
              <tr v-for="(item, index) in paged" :key="item.id" :class="{ 'is-selected': checked.includes(item.id) }">
                <td class="chk"><input v-model="checked" type="checkbox" :value="item.id" /></td>
                <td class="muted">{{ (page - 1) * pageSize + index + 1 }}</td>
                <td><PrThumb :result="item" /></td>
                <td>
                  <div class="prd-product__meta">
                    <span class="prd-product__name scf-name" :title="item.title">{{ item.title }}</span>
                    <span class="prd-product__chips"><PrSource :item="item" class="scf-source" /><input class="prd-input prd-input--sm scf-code" :class="{ 'is-warn': codeProblem(item.id) }" :value="edit(item.id).code || ''" maxlength="80" :placeholder="ut('k_4a99101ff8cb')" :aria-label="ut('k_4a99101ff8cb')" :title="codeProblem(item.id) || ut('k_30233a084fff', [item.keyword])" @change="setCode(item.id, ($event.target as HTMLInputElement).value)" /></span>
                    <small v-if="codeProblem(item.id)" class="scf-code-tip">{{ codeProblem(item.id) }}</small>
                  </div>
                </td>
                <td class="num">{{ formatPrice(item) }}</td>
                <td class="num prd-num-green">{{ item.salesValue !== undefined ? formatNumber(item.salesValue) : item.salesText || '-' }}</td>
                <td>
                  <select class="prd-select prd-select--sm scf-cat" :value="edit(item.id).category" @change="ws.setEdits([item.id], { category: ($event.target as HTMLSelectElement).value })">
                    <option value="">{{ ut('k_382f4b5559b3') }}</option>
                    <option v-for="cat in categories" :key="cat.value" :value="cat.value">{{ cat.value }}</option>
                  </select>
                </td>
                <td><input class="prd-input prd-input--sm scf-price" :value="edit(item.id).targetPrice" :placeholder="ut('k_3b97d3a0a1bf')" inputmode="numeric" @change="ws.setEdits([item.id], { targetPrice: ($event.target as HTMLInputElement).value.trim() })" /></td>
                <td><textarea class="prd-textarea scf-selling" rows="2" :value="edit(item.id).sellingPoint" :placeholder="ut('k_8e5edc5cb755')" @change="ws.setEdits([item.id], { sellingPoint: ($event.target as HTMLTextAreaElement).value.trim() })" /></td>
                <td class="center"><span class="prd-match" :class="matchClass(item.match)">{{ item.match }}%</span></td>
                <td class="center nowrap">
                  <button class="prd-btn prd-btn--xs" :class="edit(item.id).kept ? 'prd-btn--success' : 'prd-btn--outline'" @click="ws.setEdits([item.id], { kept: !edit(item.id).kept })">
                    <Check v-if="edit(item.id).kept" :size="12" />{{ edit(item.id).kept ? ut('k_9d8bebf4ea96') : ut('k_d046ac70dec3') }}
                  </button>
                  <button class="prd-icon-btn prd-icon-btn--danger" :title="ut('k_37f893ec01b4')" @click="confirmRemove = [item.id]"><Trash2 :size="14" /></button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <PrPager v-if="candidateRows.length" v-model:page="page" v-model:page-size="pageSize" :total="rows.length" :page-sizes="[10, 20, 50]" />

        <div v-if="!candidateRows.length" class="prd-empty scf-empty">
          <div class="prd-empty__icon"><Box :size="26" /></div>
          <h3>{{ ut('k_a97ec476ce57') }}</h3>
          <p>{{ ut('k_491c56e13737') }}</p>
          <button class="prd-btn prd-btn--sm" @click="ws.goStep(2)"><ArrowLeft :size="13" />{{ ut('k_61edae1b36d7') }}</button>
        </div>
      </section>

      <aside class="scf-side">
        <section class="prd-card">
          <div class="prd-card__head"><div class="prd-card__title"><Tag :size="16" />{{ ut('k_038c61887ad3', [marketOf(scheme?.market).label]) }}</div></div>
          <div class="scf-cats">
            <button v-for="cat in categories" :key="cat.value" class="scf-cat-item" :class="{ 'is-active': scheme?.category === cat.value }" :title="checked.length ? ut('k_e17a1f664883') : ut('k_142a41985c7f')" @click="pickCategory(cat.value)">
              <span class="scf-cat-item__icon">{{ cat.icon }}</span>
              <span class="scf-cat-item__name">{{ cat.value }}</span>
              <CheckCircle2 v-if="scheme?.category === cat.value" :size="16" class="scf-cat-item__on" /><Circle v-else :size="16" class="scf-cat-item__off" />
            </button>
            <button class="scf-cat-item scf-cat-item--add" @click="prompt = 'customCategory'"><Plus :size="14" />{{ ut('k_5fe215024f89') }}</button>
          </div>
          <p class="scf-cat-tip">{{ ut('k_87bee2870d34') }}</p>
        </section>
        <section class="prd-card">
          <div class="prd-card__head"><div class="prd-card__title"><Info :size="16" />{{ ut('k_51c38f7acec5') }}</div></div>
          <div class="scf-hints">
            <div><span class="prd-match prd-match--high">≥ 95%</span>{{ ut('k_5e1fe61a94c7') }}</div>
            <div><span class="prd-match prd-match--mid">85% – 94%</span>{{ ut('k_ac73f5b35455') }}</div>
            <div><span class="prd-match prd-match--low">&lt; 85%</span>{{ ut('k_f2ace5d34494') }}</div>
          </div>
          <p class="scf-cat-tip">{{ ut('k_a2bb641c8d0b') }}</p>
        </section>
      </aside>
    </div>

    <footer class="prd-footer">
      <div class="prd-footer__left">{{ ut('k_f24ddc2bef8f') }} <b>{{ checked.length }}</b> {{ ut('k_64728a772742') }} <span class="muted">|</span> {{ ut('k_3b6ef811b85a') }} <b>{{ candidateRows.length }}</b> {{ ut('k_c3b17c092495') }} <b>{{ keptCount }}</b> {{ ut('k_372545bb9e8e') }}
        <span v-if="missingInfo" class="scf-warn">{{ ut('k_abb1e8887b43', [missingInfo]) }}</span>
      </div>
      <div class="prd-footer__right">
        <span v-if="!keptReady" class="prd-footer__hint">{{ ut('k_2bb6480ca799') }}</span>
        <button class="prd-btn prd-btn--outline prd-btn--lg" @click="ws.goStep(2)"><ArrowLeft :size="16" />{{ ut('k_b17d96bfdde6') }}</button>
        <button class="prd-btn prd-btn--primary prd-btn--lg" :disabled="!keptReady" @click="ws.goStep(4)">{{ ut('k_fb50340d3ad6') }}<ArrowRight :size="16" /></button>
      </div>
    </footer>

    <PrPromptDialog
      :open="Boolean(prompt)"
      :title="promptConfig.title"
      :label="promptConfig.label"
      :kind="promptConfig.kind"
      :options="'options' in promptConfig ? promptConfig.options : []"
      :placeholder="'placeholder' in promptConfig ? promptConfig.placeholder : ''"
      :initial-value="prompt === 'category' ? scheme?.category || '' : prompt === 'code' ? startCode : ''"
      :description="prompt === 'code' && prefixHint ? ut('k_cd822c0e84e0', [prefixHint]) : undefined"
      @close="prompt = null"
      @confirm="applyPrompt"
    />
    <PrConfirmDialog :open="Boolean(confirmRemove)" :title="ut('k_37f893ec01b4')" :message="ut('k_107939101a5c', [confirmRemove?.length || 0])" :confirm-text="ut('k_0d01c5a3a219')" @close="confirmRemove = null" @confirm="doRemove" />
  </div>
</template>

<style scoped>
.scf-code { width: 92px; text-transform: uppercase; }
.scf-code::placeholder { text-transform: none; }
.scf-code.is-warn { border-color: var(--theme-tone-amber); }
.scf-code-tip { font-size: 12px; color: var(--theme-tone-amber); }
.scf-main .prd-table th:last-child, .scf-main .prd-table td:last-child { position: sticky; right: 0; background: var(--theme-panel); }
.scf-main .prd-table th:last-child { z-index: 2; }
.scf-main .prd-table th, .scf-main .prd-table td { padding-left: 7px; padding-right: 7px; }
.scf-source { font-size: 12px; color: var(--theme-text-secondary); }
.scf { display: flex; flex-direction: column; gap: 12px; }
.scf-layout { display: grid; grid-template-columns: minmax(0, 1fr) 220px; gap: 12px; align-items: start; }
.scf-main { display: flex; flex-direction: column; gap: 12px; }
.scf-counts { font-size: 13px; color: var(--theme-text-secondary); gap: 14px; }
.scf-counts b { color: var(--km-brand-text); }
.scf-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.scf-checked { display: inline-flex; align-items: center; gap: 7px; margin-right: 6px; font-size: 13px; cursor: pointer; }
.scf-checked b { color: var(--km-brand-text); }
.scf-filter { margin-left: auto; }
.scf-filter .prd-seg__btn { height: 28px; font-size: 12px; padding: 0 10px; }
.scf-name { display: -webkit-box; min-width: 124px; max-width: 220px; }
.scf-cat { width: 104px; }
.scf-price { width: 80px; text-align: right; }
.scf-selling { width: 100px; min-height: 34px; padding: 5px 8px; font-size: 12px; line-height: 1.4; resize: vertical; }
.scf-empty { border: 1px dashed var(--theme-border-control); border-radius: 8px; }
.scf-side { display: flex; flex-direction: column; gap: 12px; position: sticky; top: 0; }
.scf-cats { display: flex; flex-direction: column; gap: 6px; }
.scf-cat-item { display: flex; align-items: center; gap: 10px; height: 36px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--theme-border); background: transparent; color: var(--theme-text); font-size: 12px; cursor: pointer; text-align: left; font-family: inherit; }
.scf-cat-item:hover { border-color: color-mix(in srgb, var(--theme-accent) 45%, transparent); }
.scf-cat-item.is-active { background: color-mix(in srgb, var(--theme-accent) 14%, transparent); border-color: var(--theme-accent); }
.scf-cat-item__icon { width: 18px; text-align: center; }
.scf-cat-item__name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scf-cat-item__on { color: var(--km-brand-text); }
.scf-cat-item__off { color: var(--theme-text-muted); }
.scf-cat-item--add { justify-content: center; border-style: dashed; color: var(--theme-text-secondary); }
.scf-cat-tip { margin: 10px 0 0; font-size: 12px; color: var(--theme-text-muted); line-height: 1.5; }
.scf-hints { display: flex; flex-direction: column; gap: 10px; font-size: 12px; color: var(--theme-text-secondary); }
.scf-hints > div { display: flex; align-items: center; gap: 10px; }
.scf-hints .prd-match { min-width: 86px; white-space: nowrap; flex-shrink: 0; }
.scf-warn { font-size: 12px; color: var(--km-warning); }
.muted { color: var(--theme-text-muted); }
@media (max-width: 1360px) { .scf-layout { grid-template-columns: 1fr; } .scf-side { position: static; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
