<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, onMounted, ref } from 'vue'
import { ArrowLeft, Check, Download, Loader2, PackagePlus, Pencil, Save, Trophy } from 'lucide-vue-next'
import { useRouter } from 'vue-router'
import type { ProductResearchLiveTestRecord, ProductResearchProductEdit, ProductResearchResult } from '../../../../../shared/productResearch'
import { useSchemeWorkspace } from './useSchemeWorkspace'
import PrThumb from './PrThumb.vue'
import { researchSourceOf } from '../../../../../shared/productResearch'
import { CONCLUSIONS, conclusionMeta, downloadCsv, formatNumber, formatPercent, formatPrice, sourceLabel, marketOf, ratio, safeFileName, type Conclusion } from './productResearchUtils'

const ws = useSchemeWorkspace()
const router = useRouter()
const { scheme, liveTestRecords, resultMap, productEdits } = ws

const tab = ref<Conclusion>('excellent')
const libraryNames = ref(new Set<string>())
const libraryCodes = ref(new Set<string>())
const inLibrary = (result?: ProductResearchResult) => Boolean(result) && (libraryNames.value.has(productName(result!.title)) || libraryCodes.value.has(editMap.value.get(result!.id)?.code || '-'))
const adding = ref<string[]>([])
const completing = ref(false)

const currency = computed(() => marketOf(scheme.value?.market).currency || '本币')
const editMap = computed(() => new Map(productEdits.value.map((item) => [item.resultId, item])))

type TierRow = { record: ProductResearchLiveTestRecord; result?: ProductResearchResult; edit?: ProductResearchProductEdit }

const tiers = computed(() => Object.fromEntries(CONCLUSIONS.map((meta) => [
  meta.value,
  liveTestRecords.value
    .filter((record) => record.conclusion === meta.value)
    .map((record): TierRow => ({ record, result: resultMap.value.get(record.resultId), edit: editMap.value.get(record.resultId) }))
    .sort((a, b) => b.record.revenue - a.record.revenue),
])) as Record<Conclusion, TierRow[]>)

const rows = computed(() => tiers.value[tab.value] || [])
const tierRevenue = (key: Conclusion) => (tiers.value[key] || []).reduce((sum, item) => sum + item.record.revenue, 0)

function tone(value: string) {
  return value === 'excellent' ? 'green' : value === 'potential' ? 'amber' : value === 'observe' ? 'blue' : 'red'
}

function adviceFor(conclusion: Conclusion, cvr: number) {
  if (conclusion === 'excellent') return cvr >= 8 ? ut('k_e9be1c9d61d0') : ut('k_2770961fffb9')
  if (conclusion === 'potential') return ut('k_a7d919f9457f')
  if (conclusion === 'observe') return ut('k_d64bbb400243')
  return ut('k_172d2bbcf323')
}

function guessType(category = '', title = '') {
  const text = `${category} ${title}`.toLowerCase()
  if (/耳|bông tai|earring/.test(text)) return 'earring'
  if (/项链|dây chuyền|necklace/.test(text)) return 'necklace'
  if (/戒指|nhẫn|ring/.test(text)) return 'ring'
  if (/手链|手镯|vòng tay|bracelet/.test(text)) return 'bracelet'
  if (/包|túi|bag/.test(text)) return 'bag'
  if (/手机壳|ốp|phone/.test(text)) return 'phone_case'
  return 'general'
}

async function loadLibrary() {
  try {
    const products = await window.api.products.list() as { name: string; code?: string }[]
    libraryCodes.value = new Set(products.map((item) => item.code || '').filter(Boolean))
    libraryNames.value = new Set(products.map((item) => item.name))
  } catch { /* product library unavailable */ }
}

function codeError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  const taken = /PRODUCT_CODE_TAKEN:(.*)$/.exec(message)
  if (taken) return ut('k_2f00e6453130', [taken[1]])
  return message.includes('PRODUCT_CODE_INVALID') ? ut('k_3bb1bb7b8ddf') : message
}

function productName(title: string) {
  return title.trim().slice(0, 80)
}

async function addToLibrary(resultIds: string[]) {
  const pending = resultIds.filter((id) => {
    const result = resultMap.value.get(id)
    return result && !inLibrary(result)
  })
  if (!pending.length) { ws.notify(ut('k_4c0ca33d369f')); return }
  adding.value = pending
  let created = 0
  for (const id of pending) {
    const result = resultMap.value.get(id)!
    const record = liveTestRecords.value.find((item) => item.resultId === id)
    const edit = editMap.value.get(id)
    const now = Date.now()
    const remark = [
      `来源：选品方案「${scheme.value?.name || ''}」`,
      edit?.category ? `类目：${edit.category}` : '',
      edit?.targetPrice ? `目标售价：${edit.targetPrice} ${currency.value}` : '',
      edit?.sellingPoint ? `卖点：${edit.sellingPoint}` : '',
      record ? `直播测试：${record.sessions} 场，成交 ${formatNumber(record.revenue)} ${currency.value}，转化率 ${formatPercent(ratio(record.orders, record.clicks))}` : '',
      `采集价格：${formatPrice(result)}（${sourceLabel(researchSourceOf(result))}），销量：${result.salesText || '-'}`,
    ].filter(Boolean).join('\n')
    try {
      await window.api.products.upsert({
        name: productName(result.title),
        type: guessType(edit?.category, result.title),
        remark,
        ...(edit?.code ? { code: edit.code } : {}),
        images: result.imagePath ? [{ id: `pr-${result.id}`, productId: '', filePath: result.imagePath, fileName: result.imagePath.split(/[\\/]/).pop() || 'cover.jpg', fileSize: 0, createdAt: now, updatedAt: now, isCover: true }] : [],
      })
      libraryNames.value.add(productName(result.title))
      if (edit?.code) libraryCodes.value.add(edit.code)
      created += 1
    } catch (error) {
      ws.notify(ut('k_72e27e85e446', [result.title.slice(0, 20), codeError(error)]), 'error')
    }
  }
  adding.value = []
  if (created) ws.notify(ut('k_0a6f4f471ac1', [created]), 'success')
}

async function completeScheme() {
  completing.value = true
  const saved = await ws.save({ silent: true })
  const next = saved ? await ws.updateScheme({ status: 'completed', sopStage: 5 }) : null
  completing.value = false
  if (next) ws.notify(ut('k_47d197404edb'), 'success')
}

function exportAll() {
  const list = CONCLUSIONS.flatMap((meta) => (tiers.value[meta.value] || []).map((item) => ({ ...item, meta })))
  if (!list.length) { ws.notify(ut('k_7af2bc577f7a')); return }
  downloadCsv(`${safeFileName(scheme.value?.name || '选品')}_爆款结果`, ['分层', '商品名称', '款号', '类目', `目标售价(${currency.value})`, '卖点', '测试场次', `成交金额(${currency.value})`, '点击率', '转化率', '退款率', '主播反馈', '推荐动作'],
    list.map(({ record, result, edit, meta }) => [meta.tier, result?.title || record.resultId, edit?.code || '', edit?.category || '', edit?.targetPrice || '', edit?.sellingPoint || '', record.sessions, record.revenue,
      formatPercent(ratio(record.clicks, record.views)), formatPercent(ratio(record.orders, record.clicks)), formatPercent(record.refundRate * 100), record.hostFeedback, adviceFor(meta.value, ratio(record.orders, record.clicks))]))
}

onMounted(loadLibrary)
</script>

<template>
  <div class="sw">
    <section class="prd-card sw-main">
      <div class="prd-section-head">
        <h2><Trophy :size="22" />{{ ut('k_91b5c0754bad') }}</h2>
        <p>{{ ut('k_a55b4c38d8c8') }}</p>
        <div class="prd-section-head__right">
          <button class="prd-btn prd-btn--outline" :disabled="completing" @click="completeScheme"><Loader2 v-if="completing" :size="14" class="prd-spin" /><Save v-else :size="14" />{{ ut('k_c3c976c7c09f') }}</button>
          <button class="prd-btn prd-btn--outline" :disabled="!tiers.excellent.length || adding.length > 0" @click="addToLibrary(tiers.excellent.map((item) => item.record.resultId))"><PackagePlus :size="14" />{{ ut('k_32b17d453258') }}</button>
          <button class="prd-btn prd-btn--outline" @click="exportAll"><Download :size="14" />{{ ut('k_d733ad3e850d') }}</button>
        </div>
      </div>

      <div class="sw-tiers">
        <button v-for="meta in CONCLUSIONS" :key="meta.value" class="sw-tier" :class="[`sw-tier--${tone(meta.value)}`, { 'is-active': tab === meta.value }]" @click="tab = meta.value">
          <span class="sw-tier__icon">{{ meta.icon }}</span>
          <span class="sw-tier__text"><b>{{ meta.tier }}（{{ tiers[meta.value]?.length || 0 }}）</b><small>{{ ut('k_c47ce167dba5', [formatNumber(tierRevenue(meta.value)), currency]) }}</small></span>
        </button>
      </div>

      <div class="prd-table-wrap">
        <table class="prd-table">
          <thead>
            <tr><th>#</th><th>{{ ut('k_751c5853892e') }}</th><th>{{ ut('k_98a8c7354f46') }}</th><th>{{ ut('k_947436efd1e2') }}</th><th class="num">{{ ut('k_5ef531738e72') }}</th><th class="num">{{ ut('k_12a83bf3040f', [currency]) }}</th><th class="num">{{ ut('k_b1dca7b539fa') }}</th><th>{{ ut('k_32b3f16d102b') }}</th><th class="center">{{ ut('k_784cf3b492c0') }}</th></tr>
          </thead>
          <tbody>
            <tr v-if="!rows.length"><td colspan="9" class="prd-empty-cell">{{ ut('k_7cd3f2c322f8', [conclusionMeta(tab)?.tier]) }}</td></tr>
            <tr v-for="({ record, result, edit }, index) in rows" :key="record.id">
              <td class="muted">{{ index + 1 }}</td>
              <td>
                <div class="prd-product">
                  <PrThumb :result="result" />
                  <div class="prd-product__meta">
                    <span class="prd-product__name" :title="result?.title">{{ result?.title || ut('k_14a393b94e99') }}</span>
                    <span class="prd-product__sub">{{ ut('k_ad48e55bbd6c', [edit?.code || ut('k_e7149333ad17')]) }}<template v-if="edit?.sellingPoint"> | {{ edit.sellingPoint }}</template></span>
                  </div>
                </div>
              </td>
              <td><span class="prd-pill" :class="`prd-pill--solid-${tone(record.conclusion)}`">{{ conclusionMeta(record.conclusion)?.tier }}</span></td>
              <td class="nowrap"><span>{{ edit?.category || '-' }}</span><br /><small class="muted">{{ edit?.targetPrice ? `${edit.targetPrice} ${currency}` : ut('k_6282da374f03') }}</small></td>
              <td class="num">{{ record.sessions }}</td>
              <td class="num nowrap">{{ formatNumber(record.revenue) }}</td>
              <td class="num prd-num-green">{{ formatPercent(ratio(record.orders, record.clicks)) }}</td>
              <td><span class="sw-advice">{{ adviceFor(record.conclusion as Conclusion, ratio(record.orders, record.clicks)) }}</span></td>
              <td class="center nowrap">
                <template v-if="record.conclusion === 'excellent' || record.conclusion === 'potential'">
                  <span v-if="inLibrary(result)" class="prd-pill prd-pill--green"><Check :size="11" />{{ ut('k_4b91444e5e04') }}</span>
                  <button v-else class="prd-btn prd-btn--xs prd-btn--soft" :disabled="adding.includes(record.resultId) || !result" @click="addToLibrary([record.resultId])">
                    <Loader2 v-if="adding.includes(record.resultId)" :size="11" class="prd-spin" /><PackagePlus v-else :size="11" />{{ ut('k_36029fe245d4') }}
                  </button>
                </template>
                <button v-else class="prd-btn prd-btn--xs prd-btn--outline" @click="ws.goStep(4)"><Pencil :size="11" />{{ ut('k_48af5b78a9cd') }}</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <footer class="prd-footer">
      <div class="prd-footer__left">
        {{ ut('k_8ffa29547ab7') }} <b>{{ liveTestRecords.length }}</b> {{ ut('k_61d84312d62d') }} <b>{{ tiers.excellent.length }}</b> {{ ut('k_58f98d47c30d') }} <b>{{ tiers.potential.length }}</b> {{ ut('k_f7b2a6ee68ec') }}
        <span v-if="scheme?.status === 'completed'" class="prd-pill prd-pill--blue"><Check :size="11" />{{ ut('k_d2543622403e') }}</span>
      </div>
      <div class="prd-footer__right">
        <button class="prd-btn prd-btn--outline prd-btn--lg" @click="ws.goStep(4)"><ArrowLeft :size="16" />{{ ut('k_347dea362c0d') }}</button>
        <button class="prd-btn prd-btn--primary prd-btn--lg" @click="router.push({ name: 'product-research' })">{{ ut('k_c7e8085b232a') }}</button>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.sw { display: flex; flex-direction: column; gap: 12px; }
.sw-main { display: flex; flex-direction: column; gap: 14px; }
.sw-tiers { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.sw-tier { --tone: var(--theme-accent); display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 8px; border: 1px solid var(--theme-border); background: var(--theme-panel-soft); color: var(--theme-text); cursor: pointer; text-align: left; font-family: inherit; transition: all .15s; }
.sw-tier--amber { --tone: var(--km-chart-4); } .sw-tier--blue { --tone: var(--km-chart-2); } .sw-tier--red { --tone: var(--km-danger); }
.sw-tier:hover { border-color: color-mix(in srgb, var(--tone) 50%, transparent); }
.sw-tier.is-active { border-color: var(--tone); background: color-mix(in srgb, var(--tone) 14%, var(--theme-panel)); }
.sw-tier__icon { width: 36px; height: 36px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; font-size: 18px; background: color-mix(in srgb, var(--tone) 18%, transparent); color: var(--tone); flex-shrink: 0; }
.sw-tier__text { display: flex; flex-direction: column; gap: 2px; }
.sw-tier__text b { font-size: 14px; }
.sw-tier__text small { font-size: 12px; color: var(--theme-text-muted); }
.sw-advice { font-size: 12px; color: var(--theme-text-secondary); }
.sw-main td small { font-size: 12px; }
.muted { color: var(--theme-text-muted); }
@media (max-width: 1100px) { .sw-tiers { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
