<script setup lang="ts">
// 导出达人：勾选的人或全部筛选结果，字段自己勾，Excel / CSV。
import { computed, ref, watch } from 'vue'
import { vNeed } from '@/lib/teamNeed'
import { Download, Info, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubContact, CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_EXPORT_DEFAULT, CREATOR_HUB_EXPORT_FIELDS, type CreatorHubExportField, type CreatorHubMyRow } from '../../../../../shared/creatorHubFind'
import { zaloNumber } from '../../../../../shared/creatorHubContacts'
import type { OutreachMark } from '../../../../../shared/creatorOutreach'
import { creatorHubError, formatCount, formatDate, formatPercent, moneyPlanOf } from './creatorHubFormat'

type AnyRow = CreatorHubPoolRow | CreatorHubMyRow
/** 「我的达人」的行里不带联系方式，打开时读一遍 */
const contacts = ref<Map<string, CreatorHubContact>>(new Map())
const props = defineProps<{ open: boolean; rows: AnyRow[]; allRows: AnyRow[]; shops: CreatorHubShop[]; marks?: Record<string, OutreachMark>; source: string; fileName: string }>()
const emit = defineEmits<{ close: []; notify: [text: string, tone: 'success' | 'error' | 'info'] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const FIELDS_KEY = 'creatorHub.exportFields'

const scope = ref<'selected' | 'all'>('selected')
const format = ref<'xlsx' | 'csv'>('xlsx')
const fields = ref<Set<CreatorHubExportField>>(new Set(readFields()))
const busy = ref(false)

function readFields(): CreatorHubExportField[] {
  try {
    const value = JSON.parse(localStorage.getItem(FIELDS_KEY) || 'null')
    if (Array.isArray(value)) return value.filter((item) => CREATOR_HUB_EXPORT_FIELDS.includes(item))
  } catch { /* ignore */ }
  return [...CREATOR_HUB_EXPORT_DEFAULT]
}
watch(() => props.open, (open) => { if (open) scope.value = props.rows.length ? 'selected' : 'all' })

const target = computed(() => (scope.value === 'selected' ? props.rows : props.allRows))
const allOn = computed(() => CREATOR_HUB_EXPORT_FIELDS.every((field) => fields.value.has(field)))

function toggle(field: CreatorHubExportField) {
  const next = new Set(fields.value)
  if (next.has(field)) next.delete(field)
  else next.add(field)
  fields.value = next
}
function toggleAll() {
  fields.value = allOn.value ? new Set(['name']) : new Set(CREATOR_HUB_EXPORT_FIELDS)
}

const isMy = (row: AnyRow): row is CreatorHubMyRow => 'creatorHandle' in row
function relation(row: AnyRow) {
  const parts: string[] = []
  if (isMy(row)) {
    if (row.samplesShipped) parts.push(t('creatorHub.find.export.rel.samples', { count: row.samplesShipped }))
    if (row.videos) parts.push(t('creatorHub.find.export.rel.videos', { count: row.videos }))
    if (row.orders) parts.push(t('creatorHub.find.export.rel.orders', { count: row.orders }))
  } else {
    if (row.ourSamples) parts.push(t('creatorHub.find.export.rel.samples', { count: row.ourSamples }))
    else if (row.collaborated) parts.push(t('creatorHub.discover.collaborated'))
    if (row.invitedIn90d) parts.push(t('creatorHub.discover.invited'))
  }
  const mark = props.marks?.[isMy(row) ? row.key : row.id]
  if (mark?.invitedAt) parts.push(`${t('creatorHub.find.export.rel.invited')} ${formatDate(mark.invitedAt)}`)
  if (mark?.messagedAt) parts.push(`${t('creatorHub.find.export.rel.messaged')} ${formatDate(mark.messagedAt)}`)
  return parts.join('；') || t('creatorHub.find.never')
}
function cell(row: AnyRow, field: CreatorHubExportField, rate: number): string | number {
  const my = isMy(row)
  const handle = my ? row.creatorHandle : row.handle
  const nickname = my ? row.creatorNickname : row.nickname
  const contact = my ? contacts.value.get(`${row.shopId}:${row.creatorId}`) : row.contact
  switch (field) {
    case 'name': return handle ? `${nickname || handle} (@${handle})` : nickname || row.creatorId
    case 'link': return handle ? `https://www.tiktok.com/@${handle}` : ''
    case 'followers': return row.followers || 0
    case 'categories': return my ? '' : row.categories.join(' / ')
    case 'gmv': {
      const gmv = row.gmv
      return gmv != null ? Math.round(gmv * rate * 100) / 100 : (!my && row.gmvRange) || ''
    }
    case 'units': return my ? row.orders : row.unitsSold
    case 'fulfillment': return row.platformFulfillmentRate == null ? '' : formatPercent(row.platformFulfillmentRate, 0)
    case 'avgViews': return my ? '' : row.avgViews
    case 'audience': return my || !row.topGender ? '' : `${row.topGender.key}${row.topGender.share != null ? ` ${formatPercent(row.topGender.share, 0)}` : ''}${row.topAges[0] ? ` · ${row.topAges[0]}` : ''}`
    case 'zalo': return zaloNumber(contact) || ''
    case 'phone': return contact?.phone || ''
    case 'email': return contact?.email || ''
    case 'relation': return relation(row)
    case 'sources': return my ? '' : row.sources.join(' / ')
    case 'tags': return [...row.tags, row.note || ''].filter(Boolean).join(' / ')
    case 'score': return row.score
  }
}

async function run() {
  if (!target.value.length || busy.value) return
  busy.value = true
  const chosen = CREATOR_HUB_EXPORT_FIELDS.filter((field) => fields.value.has(field))
  try { localStorage.setItem(FIELDS_KEY, JSON.stringify(chosen)) } catch { /* ignore */ }
  try {
    if (target.value.some(isMy) && ['zalo', 'phone', 'email'].some((field) => chosen.includes(field as CreatorHubExportField))) {
      contacts.value = new Map((await api.listContacts()).map((item) => [item.id, item]))
    }
    // 几个店币种不一样时统一换成人民币，表头写的币种才对得上每一行
    const plan = moneyPlanOf(target.value.map((row) => row.shopId), props.shops)
    const allMy = target.value.every(isMy)
    const header = chosen.map((field) => (field === 'gmv' ? `${t('creatorHub.find.export.fields.gmv')} (${plan.currency})` : field === 'units' && allMy ? t('creatorHub.find.export.fields.orders') : t(`creatorHub.find.export.fields.${field}`)))
    const result = await api.exportCreators({ fileName: props.fileName, format: format.value, header, rows: target.value.map((row) => chosen.map((field) => cell(row, field, plan.factor(row.shopId)))) })
    if (result.saved) {
      emit('notify', t('creatorHub.find.export.done', { count: result.count }), 'success')
      emit('close')
    }
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') } finally { busy.value = false }
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value })
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog cf-dlg ch-page" role="dialog" aria-modal="true" data-testid="creator-hub-export-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Download :size="19" /></span>
            <div><h2>{{ t('creatorHub.find.export.title') }}</h2><span class="co-who">{{ source }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="co-label"><b>{{ t('creatorHub.find.export.who') }}</b></div>
          <div class="cf-opt">
            <label><input v-model="scope" type="radio" value="selected" :disabled="!rows.length" /><span>{{ t('creatorHub.find.export.selected', { count: formatCount(rows.length) }) }}</span></label>
            <label v-if="allRows !== rows"><input v-model="scope" type="radio" value="all" /><span>{{ t('creatorHub.find.export.all', { count: formatCount(allRows.length) }) }}</span></label>
          </div>
          <div class="co-label"><b>{{ t('creatorHub.find.export.what') }}</b><span class="co-right"><button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="toggleAll">{{ allOn ? t('creatorHub.find.export.none') : t('creatorHub.find.export.allFields') }}</button></span></div>
          <div class="cf-fields">
            <label v-for="field in CREATOR_HUB_EXPORT_FIELDS" :key="field"><input type="checkbox" :checked="fields.has(field)" @change="toggle(field)" />{{ t(`creatorHub.find.export.fields.${field}`) }}</label>
          </div>
          <div class="co-label"><b>{{ t('creatorHub.find.export.format') }}</b></div>
          <div class="cf-opt">
            <label><input v-model="format" type="radio" value="xlsx" /><span>Excel (.xlsx)</span></label>
            <label><input v-model="format" type="radio" value="csv" /><span>CSV</span></label>
          </div>
        </div>
        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.find.export.contactNote') }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button v-need="'exportDelete'" class="vg-btn vg-btn--primary" :disabled="busy || !target.length || !fields.size" data-testid="creator-hub-export-run" @click="run"><Download :size="14" />{{ t('creatorHub.find.export.run', { count: formatCount(target.length) }) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
